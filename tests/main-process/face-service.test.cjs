/**
 * 人像整理：照片级「从人物移除 / 移动到其他人物」与相似人物建议。
 *
 * 这三个动作只读写 faces.json 的 assignments，不加载 ONNX、不解码图片，
 * 因此可以用内存 store 直接驱动 service，验证「改归属不碰照片、空人物被回收」。
 *
 * 运行：npm run test:main -- face-service
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const arcface = require('../../electron/main/face/arcface.cjs');
const { createFaceService } = require('../../electron/main/face/service.cjs');
const { createChecker } = require('./harness.cjs');

const { check, section, summary } = createChecker();

const encode = (values) =>
  arcface.encodeEmbedding(arcface.normalizeEmbedding(Float32Array.from(values)));

/** 用内存 store 建一个 service 实例；不触碰磁盘上的用户数据 */
function createService(index) {
  const state = { data: index };
  const store = {
    readStore: async () => state.data,
    mergeStore: async (fileName, patch) => {
      state.data = { ...state.data, ...patch };
      return true;
    },
  };
  const service = createFaceService({
    userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pm-face-service-')),
    nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
    store,
    ensureThumbnail: async () => null,
    isPathAuthorized: () => false,
    unauthorizedError: '未授权',
    send: () => {},
    logger: { warn() {}, error() {} },
  });
  return { service, state };
}

function seed() {
  return {
    version: 1,
    modelId: 'buffalo_sc',
    updatedAt: 1,
    entries: {
      a: { faces: [{ embedding: encode([1, 0, 0]) }, { embedding: encode([0, 1, 0]) }] },
      b: { faces: [{ embedding: encode([1, 0.05, 0]) }] },
      c: { faces: [{ embedding: encode([0, 0, 1]) }] },
    },
    people: [
      { id: 'p1', name: '甲', createdAt: 1 },
      { id: 'p2', name: '', createdAt: 2 },
      { id: 'p3', name: '', createdAt: 3 },
    ],
    assignments: {
      'a#0': 'p1',
      'a#1': 'p1',
      'b#0': 'p2',
      'c#0': 'p3',
    },
  };
}

function expectError(run, message) {
  return run().then(
    () => false,
    (error) => error.message === message
  );
}

async function main() {
  section('相似人物建议');
  {
    const { service } = createService(seed());
    const result = await service.similarPeople();
    check('返回一对相似人物', result.pairs.length === 1, JSON.stringify(result.pairs));
    check(
      '合并建议指向 p1 / p2',
      result.pairs[0]?.aId === 'p1' && result.pairs[0]?.bId === 'p2',
      JSON.stringify(result.pairs[0])
    );
    check('相似度超过建议阈值', result.pairs[0]?.similarity > 0.3);
    check('参与比较的人物数与索引一致', result.checked === 3 && result.truncated === false);
  }

  section('移动到其他人物');
  {
    const { service, state } = createService(seed());
    const result = await service.reassignPhotos('p1', 'p2', ['a']);
    check('一张照片里的两张脸都换了归属', result.moved === 2 && result.targetId === 'p2');
    check('源人物已空并被移出索引', result.personRemoved === true);
    check(
      'assignments 指向目标人物',
      state.data.assignments['a#0'] === 'p2' && state.data.assignments['a#1'] === 'p2'
    );
    check(
      '目标人物人脸数重算为 3',
      state.data.people.find((person) => person.id === 'p2')?.faceCount === 3
    );
    check(
      '照片索引本身没有被删除',
      Array.isArray(state.data.entries.a.faces) && state.data.entries.a.faces.length === 2
    );
  }

  section('从人物中移除照片');
  {
    const { service, state } = createService(seed());
    const result = await service.reassignPhotos('p1', null, ['a']);
    check('移除只解除归属', result.moved === 2 && result.targetId === null);
    check(
      'assignments 里不再有源人物的脸',
      !state.data.assignments['a#0'] && !state.data.assignments['a#1']
    );
    check('源人物没有剩余人脸时被回收', result.personRemoved === true);
    check(
      '照片特征与封面留在 entries 里',
      state.data.entries.a.faces.length === 2 && state.data.entries.b.faces.length === 1
    );
  }

  section('人物仍有其他照片时保留');
  {
    const index = seed();
    index.assignments['b#0'] = 'p1';
    index.people = index.people.filter((person) => person.id !== 'p2');
    const { service, state } = createService(index);
    const result = await service.reassignPhotos('p1', null, ['a']);
    check('只移除选中的照片', result.moved === 2 && result.personRemoved === false);
    check('其他照片的归属保持不动', state.data.assignments['b#0'] === 'p1');
    check(
      '剩余人脸数正确',
      state.data.people.find((person) => person.id === 'p1')?.faceCount === 1
    );
  }

  section('合并可拆回');
  {
    const { service, state } = createService(seed());
    const merged = await service.mergePeople('p1', ['p2']);
    check('合并移动了 p2 的人脸', merged.moved === 1 && merged.targetId === 'p1');
    check(
      '合并记录写进目标人物',
      state.data.people.find((p) => p.id === 'p1')?.mergedFrom?.length === 1
    );
    const people = await service.listPeople();
    check('人物摘要带可拆回人数', people.find((person) => person.id === 'p1')?.mergedCount === 1);

    const split = await service.splitPerson('p1');
    check('拆回 1 位人物与 1 张脸', split.restored === 1 && split.moved === 1);
    check('原人物 id 与名字恢复', split.people[0]?.id === 'p2' && split.people[0]?.name === '');
    check('脸键回到原人物', state.data.assignments['b#0'] === 'p2');
    check(
      '目标保留自己的人脸',
      state.data.assignments['a#0'] === 'p1' && state.data.assignments['a#1'] === 'p1'
    );
    check('合并记录已清除', !state.data.people.find((p) => p.id === 'p1')?.mergedFrom);
    check(
      '再次拆回报可读错误',
      await expectError(() => service.splitPerson('p1'), '这位人物没有可拆回的合并')
    );
  }

  section('嵌套合并可一次拆回全部来源');
  {
    const { service, state } = createService(seed());
    await service.mergePeople('p1', ['p2']);
    await service.mergePeople('p3', ['p1']);
    check(
      '目标 p3 记录了两个来源组',
      state.data.people.find((person) => person.id === 'p3')?.mergedFrom?.length === 2
    );
    const split = await service.splitPerson('p3');
    check('拆回 p1 与 p2 两位人物', split.restored === 2 && split.moved === 3);
    check(
      'a 组回到 p1、b 组回到 p2、p3 保留自己',
      state.data.assignments['a#0'] === 'p1' &&
        state.data.assignments['a#1'] === 'p1' &&
        state.data.assignments['b#0'] === 'p2' &&
        state.data.assignments['c#0'] === 'p3'
    );
  }

  section('合并后被手动移走的脸不被拆回追回');
  {
    const { service, state } = createService(seed());
    await service.mergePeople('p1', ['p2']);
    await service.reassignPhotos('p1', 'p3', ['b']);
    const split = await service.splitPerson('p1');
    check('没有仍归属目标的脸可拆回', split.restored === 0 && split.moved === 0);
    check('手动纠正的归属保持不动', state.data.assignments['b#0'] === 'p3');
    check('p2 不会被复活', !state.data.people.some((person) => person.id === 'p2'));
  }

  section('参数校验');
  {
    const { service } = createService(seed());
    check(
      '人物不存在时报可读错误',
      await expectError(() => service.reassignPhotos('nope', null, ['a']), '人物不存在')
    );
    check(
      '目标人物不存在时报可读错误',
      await expectError(() => service.reassignPhotos('p1', 'nope', ['a']), '目标人物不存在')
    );
    check(
      '不能移动到同一个人物',
      await expectError(() => service.reassignPhotos('p1', 'p1', ['a']), '不能移动到同一个人物')
    );
    check(
      '没有选择照片时直接拒绝',
      await expectError(() => service.reassignPhotos('p1', null, []), '请选择照片')
    );
    check(
      '选中照片里没有该人物的脸时如实报错',
      await expectError(
        () => service.reassignPhotos('p3', null, ['a']),
        '所选照片里没有该人物的面孔'
      )
    );
  }

  process.exit(summary());
}

void main();
