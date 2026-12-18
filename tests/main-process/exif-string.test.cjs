/**
 * EXIF 字段字符串归一化回归测试。
 *
 * 背景：ExifReader 的 description 对少数标签会给出数值（如 ISO、光圈、
 * 焦距），而渲染层按 string 使用并对它调 `.trim()`，偶发触发
 * `(value ?? "").trim is not a function` 的界面崩溃。修法是在解析出口
 * 统一转成字符串；这条守卫钉住「字符串 / 数值 / 数组 / 空值」的归一化结果。
 *
 * 运行：npm run test:main -- exif-string
 */
const { createChecker } = require('./harness.cjs');
const { toExifString } = require('../../electron/main/media/exif.cjs');

const { check, section, summary } = createChecker();

section('EXIF 字段字符串归一化');

check('字符串原样保留', toExifString('Apple') === 'Apple');
check('空字符串保持空字符串', toExifString('') === '');
check('小数数值转成十进制字符串', toExifString(2.8) === '2.8');
check('整数数值转成字符串', toExifString(100) === '100');
check('数值数组用逗号连接', toExifString([100, 200]) === '100, 200');
check('undefined 保持 undefined', toExifString(undefined) === undefined);
check('null 转成 undefined', toExifString(null) === undefined);
check('布尔值转成字符串', toExifString(true) === 'true');

process.exit(summary());
