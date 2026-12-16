import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FaceModelStatus,
  FacePerson,
  FacePersonPhotoRef,
  FaceScanDone,
  FaceScanState,
  FaceStatus,
  Photo,
} from '@/types';
import { photoTakenTime } from '@/lib/media/photoTime';
import { isImagePhoto } from '@/utils';
import { finishActivity, reportActivity } from '@/lib/state/activity';

const IDLE_SCAN: FaceScanState = {
  isScanning: false,
  phase: 'idle',
  done: 0,
  total: 0,
  current: '',
  faces: 0,
  failed: 0,
};

function errorOf(result: { ok: boolean; error?: string }): string | null {
  return result.ok ? null : result.error || '操作失败';
}

/**
 * 人物视图的状态与动作。
 *
 * 特征向量只存在主进程的 faces.json 里，渲染层只拿「人物摘要 + fileId」，
 * 因此这里永远不需要把几百 KB 的向量塞进 React state。
 */
export function useFaceRecognition(photos: Photo[]) {
  const [status, setStatus] = useState<FaceStatus | null>(null);
  const [people, setPeople] = useState<FacePerson[]>([]);
  const [personPhotos, setPersonPhotos] = useState<Photo[]>([]);
  const [selectedPerson, setSelectedPerson] = useState<FacePerson | null>(null);
  /** 人物详情照片是否仍在读取：与「照片已不在图库」区分开，避免打开瞬间闪空态 */
  const [personLoading, setPersonLoading] = useState(false);
  /** 连点不同人物时只接受最后一次请求的结果，避免照片串到别人身上 */
  const personRequestRef = useRef(0);
  const [model, setModel] = useState<FaceModelStatus | null>(null);
  const [scan, setScan] = useState<FaceScanState>(IDLE_SCAN);
  /** 扫描活动上报：开始 / 结束 / 是否由用户取消 / 完成摘要 */
  const scanActiveRef = useRef(false);
  const scanCancelledRef = useRef(false);
  const scanDoneSummaryRef = useRef('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const photosRef = useRef(photos);
  photosRef.current = photos;

  const photoByFileId = useMemo(
    () => new Map(photos.map((photo) => [photo.fileId, photo])),
    [photos]
  );

  const refreshPeople = useCallback(async () => {
    const result = await window.electronAPI.listFacePeople();
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setPeople(result.data);
  }, []);

  const refreshStatus = useCallback(async () => {
    const result = await window.electronAPI.getFaceStatus();
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setStatus(result.data);
    setModel(result.data.model);
    setScan(result.data.scan);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await Promise.all([refreshStatus(), refreshPeople()]);
    } finally {
      setLoading(false);
    }
  }, [refreshStatus, refreshPeople]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // 主进程事件：下载进度 / 扫描进度 / 完成与失败
  useEffect(() => {
    const offModel = window.electronAPI.onFaceModelProgress((progress) => {
      setModel(progress);
      setError(progress.state === 'error' ? progress.error : null);
    });
    const offModelError = window.electronAPI.onFaceModelError(({ message }) => {
      setError(message);
    });
    const offScan = window.electronAPI.onFaceScanProgress((progress) => {
      setScan(progress);
    });
    const offDone = window.electronAPI.onFaceScanDone((summary: FaceScanDone) => {
      const message =
        summary.faces > 0
          ? `识别完成：${summary.faces} 张人脸，${summary.people} 位人物${
              summary.failed > 0 ? `，${summary.failed} 张失败` : ''
            }`
          : '识别完成：这批照片里没有找到人脸';
      scanDoneSummaryRef.current = message;
      setScan((prev) => ({ ...prev, isScanning: false, phase: 'done' }));
      setNotice(message);
      void refreshPeople();
      void refreshStatus();
    });
    const offScanError = window.electronAPI.onFaceScanError(({ message }) => {
      setError(message);
      setScan((prev) => ({ ...prev, isScanning: false, phase: 'error' }));
    });
    const offStatus = window.electronAPI.onFaceStatusChanged(() => {
      void refreshStatus();
      void refreshPeople();
    });

    return () => {
      offModel();
      offModelError();
      offScan();
      offDone();
      offScanError();
      offStatus();
    };
  }, [refreshPeople, refreshStatus]);

  const downloadModel = useCallback(async () => {
    setError(null);
    setNotice(null);
    setModel((prev) =>
      prev
        ? { ...prev, state: 'downloading', percent: 0, error: null }
        : { state: 'downloading', percent: 0, received: 0, total: 0, error: null }
    );
    const result = await window.electronAPI.downloadFaceModel();
    const failure = errorOf(result);
    if (failure) {
      setError(failure);
      setModel((prev) => (prev ? { ...prev, state: 'error', error: failure } : prev));
    }
  }, []);

  const cancelModelDownload = useCallback(() => {
    void window.electronAPI.cancelFaceModelDownload();
    setModel((prev) => (prev ? { ...prev, state: 'missing', percent: 0 } : prev));
  }, []);

  const startScan = useCallback(async (force = false) => {
    setError(null);
    setNotice(null);
    // flatMap 而不是 filter+map：`path` / `fileId` 都是可选字段，
    // 这样写能让编译器确认传下去的都是 string，不必在调用点加断言。
    const candidates = photosRef.current.flatMap((photo) =>
      photo.path && photo.fileId && isImagePhoto(photo)
        ? [{ path: photo.path, fileId: photo.fileId }]
        : []
    );
    if (candidates.length === 0) {
      setError('当前图库没有可识别的照片');
      return;
    }
    const result = await window.electronAPI.startFaceScan(candidates, { force });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    scanCancelledRef.current = false;
    scanDoneSummaryRef.current = '';
    setScan({
      isScanning: true,
      phase: 'preparing',
      done: 0,
      total: result.data.total,
      current: '',
      faces: 0,
      failed: 0,
    });
  }, []);

  const cancelScan = useCallback(() => {
    scanCancelledRef.current = true;
    void window.electronAPI.cancelFaceScan();
  }, []);

  const clearIndex = useCallback(async () => {
    setBusy(true);
    try {
      const result = await window.electronAPI.clearFaceIndex();
      const failure = errorOf(result);
      if (failure) {
        setError(failure);
        return;
      }
      personRequestRef.current += 1;
      setPersonLoading(false);
      setSelectedPerson(null);
      setPersonPhotos([]);
      setPeople([]);
      setNotice('已清空人物数据，原照片不受影响');
      await refreshStatus();
    } finally {
      setBusy(false);
    }
  }, [refreshStatus]);

  const renamePerson = useCallback(async (personId: string, name: string) => {
    const result = await window.electronAPI.renameFacePerson(personId, name);
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    const nextName = result.data.name;
    setPeople((prev) =>
      prev.map((person) => (person.id === personId ? { ...person, name: nextName } : person))
    );
    setSelectedPerson((prev) =>
      prev && prev.id === personId ? { ...prev, name: nextName } : prev
    );
    return true;
  }, []);

  const mergePeople = useCallback(
    async (sourceIds: string[]) => {
      const target = people.find((person) => sourceIds.includes(person.id));
      if (!target || sourceIds.length < 2) return false;
      setBusy(true);
      try {
        const others = sourceIds.filter((id) => id !== target.id);
        const result = await window.electronAPI.mergeFacePeople(target.id, others);
        const failure = errorOf(result);
        if (failure) {
          setError(failure);
          return false;
        }
        setNotice(`已合并 ${others.length + 1} 位人物`);
        await refreshPeople();
        return true;
      } finally {
        setBusy(false);
      }
    },
    [people, refreshPeople]
  );

  /**
   * 拆回合并：把合并结果恢复成合并前的各位人物。
   * 只改 faces.json 的归属；当前正看这位人物时同步刷新照片墙。
   */
  const splitPerson = useCallback(
    async (personId: string) => {
      setBusy(true);
      try {
        const result = await window.electronAPI.splitFacePerson(personId);
        if (!result.ok) {
          setError(result.error);
          return null;
        }
        const { restored, targetId } = result.data;
        setNotice(
          restored > 0
            ? `已拆回 ${restored} 位人物；只改人物归属，照片未动`
            : '合并记录已失效，没有可拆回的人物'
        );
        const listResult = await window.electronAPI.listFacePeople();
        if (listResult.ok) {
          setPeople(listResult.data);
          if (selectedPerson?.id === targetId) {
            const updated = listResult.data.find((person) => person.id === targetId);
            if (updated) {
              setSelectedPerson(updated);
              const photosResult = await window.electronAPI.getFacePersonPhotos(targetId);
              if (photosResult.ok) {
                const matched = photosResult.data
                  .map((ref: FacePersonPhotoRef) => photoByFileId.get(ref.fileId))
                  .filter((photo): photo is Photo => Boolean(photo));
                matched.sort((a, b) => photoTakenTime(b) - photoTakenTime(a));
                setPersonPhotos(matched);
              }
            } else {
              setSelectedPerson(null);
              setPersonPhotos([]);
            }
          }
        } else {
          await refreshPeople();
        }
        await refreshStatus();
        return result.data;
      } finally {
        setBusy(false);
      }
    },
    [photoByFileId, refreshPeople, refreshStatus, selectedPerson]
  );

  /**
   * 照片级纠正：把选中的照片从当前人物移除（targetId=null），或移到另一位人物。
   * 只改人物归属，不删除照片，也不影响其他人物。
   */
  const reassignPersonPhotos = useCallback(
    async (personId: string, targetId: string | null, fileIds: string[]) => {
      if (!personId || fileIds.length === 0) return null;
      setBusy(true);
      try {
        const result = await window.electronAPI.reassignFacePhotos({
          personId,
          targetId,
          fileIds,
        });
        if (!result.ok) {
          setError(result.error);
          return null;
        }
        const { personRemoved } = result.data;
        setPersonPhotos((prev) =>
          prev.filter((photo) => !photo.fileId || !fileIds.includes(photo.fileId))
        );
        const target = targetId ? people.find((person) => person.id === targetId) : null;
        setNotice(
          target
            ? `已把 ${fileIds.length} 张照片移到「${target.name || '未命名'}」`
            : `已从该人物移除 ${fileIds.length} 张照片，照片仍在图库`
        );
        setSelectedPerson((prev) => {
          if (!prev || prev.id !== personId) return prev;
          if (personRemoved) return null;
          return { ...prev, photoCount: Math.max(0, prev.photoCount - fileIds.length) };
        });
        if (personRemoved) {
          personRequestRef.current += 1;
          setPersonLoading(false);
          setPersonPhotos([]);
        }
        await Promise.all([refreshPeople(), refreshStatus()]);
        return result.data;
      } finally {
        setBusy(false);
      }
    },
    [people, refreshPeople, refreshStatus]
  );

  /** 相似人物建议：只在用户点开面板时计算，避免每次进入人物页都解码全部特征 */
  const findSimilarPeople = useCallback(async () => {
    const result = await window.electronAPI.findSimilarFacePeople();
    if (!result.ok) {
      setError(result.error);
      return null;
    }
    return result.data;
  }, []);

  const openPerson = useCallback(
    async (person: FacePerson) => {
      const requestId = ++personRequestRef.current;
      setSelectedPerson(person);
      setPersonPhotos([]);
      setPersonLoading(true);
      try {
        const result = await window.electronAPI.getFacePersonPhotos(person.id);
        if (requestId !== personRequestRef.current) return;
        if (!result.ok) {
          setError(result.error);
          return;
        }
        const matched = result.data
          .map((ref: FacePersonPhotoRef) => photoByFileId.get(ref.fileId))
          .filter((photo): photo is Photo => Boolean(photo));
        matched.sort((a, b) => photoTakenTime(b) - photoTakenTime(a));
        setPersonPhotos(matched);
      } finally {
        if (requestId === personRequestRef.current) setPersonLoading(false);
      }
    },
    [photoByFileId]
  );

  const closePerson = useCallback(() => {
    personRequestRef.current += 1;
    setPersonLoading(false);
    setSelectedPerson(null);
    setPersonPhotos([]);
  }, []);

  /** 人物扫描同步到统一活动状态（顶栏指示器 / Dock 进度 / 完成通知） */
  const {
    isScanning: scanIsRunning,
    current: scanCurrent,
    done: scanDone,
    total: scanTotal,
    phase: scanPhase,
  } = scan;
  useEffect(() => {
    if (scanIsRunning) {
      scanActiveRef.current = true;
      reportActivity({
        id: 'face-scan',
        kind: 'faces',
        label: '识别人物',
        detail: scanCurrent || undefined,
        progress: scanTotal > 0 ? Math.min(1, scanDone / scanTotal) : null,
        cancel: cancelScan,
      });
      return;
    }
    if (!scanActiveRef.current) return;
    scanActiveRef.current = false;
    if (scanCancelledRef.current) {
      finishActivity('face-scan', { state: 'cancelled' });
    } else if (scanPhase === 'error') {
      finishActivity('face-scan', { state: 'failed' });
    } else {
      finishActivity('face-scan', {
        state: 'done',
        summary: scanDoneSummaryRef.current || '人物识别完成',
      });
    }
  }, [scanIsRunning, scanCurrent, scanDone, scanTotal, scanPhase, cancelScan]);

  return {
    status,
    model,
    scan,
    people,
    personPhotos,
    personLoading,
    selectedPerson,
    loading,
    busy,
    error,
    notice,
    setError,
    setNotice,
    refresh,
    downloadModel,
    cancelModelDownload,
    startScan,
    cancelScan,
    clearIndex,
    renamePerson,
    mergePeople,
    splitPerson,
    reassignPersonPhotos,
    findSimilarPeople,
    openPerson,
    closePerson,
  };
}
