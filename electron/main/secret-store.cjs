'use strict';

/**
 * 系统密钥串封装（F37）。
 *
 * 只做一件事：把字符串变成「可以安全写进 JSON 的 base64」，以及反向还原。
 * 不碰文件、不决定存哪 —— 存储仍归 store.cjs，调用点在 ai.cjs。
 *
 * ## 为什么单独一层
 *
 * `safeStorage` 在 app ready 之前不可用，且在 Linux / 无钥匙串环境里可能
 * `isEncryptionAvailable()` 为 false。这两个事实决定了调用方必须能「先问再写」，
 * 而不是 try/catch 一个必然抛异常的调用。把「可用性」显式暴露出来，
 * 才能让上层在不可用时**拒绝写入**而不是静默降级写明文。
 *
 * ## 为什么不可用时不降级
 *
 * 明文密钥写进 `ai-config.json` 是这一批要消灭的东西（公开测试分发，
 * 用户的机器不是作者的机器）。降级写明文等于把这个缺陷换个条件保留下来，
 * 而且用户毫不知情。宁可让保存失败并说明原因，也不写一份看起来成功、
 * 实际是明文的配置。
 */

function noop() {}

function createSecretStore({ safeStorage, logger } = {}) {
  const log = logger ?? { warn: noop, info: noop };

  /**
   * 密钥串是否可用。
   *
   * macOS 上它取决于登录钥匙串能否解锁；在无图形界面的测试 / CI 环境里
   * 桩对象可能整个缺失 —— 两种情况都返回 false，由调用方给用户可读的说明。
   */
  function isAvailable() {
    try {
      return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
    } catch (error) {
      log.warn('[secret] 检测密钥串可用性失败:', error?.message || error);
      return false;
    }
  }

  /**
   * 加密。返回 base64 字符串或 null（不可用 / 失败）。
   * 返回 null 而不是抛异常：调用方要的是「能不能写」，不是堆栈。
   */
  function encrypt(plain) {
    if (typeof plain !== 'string' || plain.length === 0) return null;
    if (!isAvailable()) return null;
    try {
      return safeStorage.encryptString(plain).toString('base64');
    } catch (error) {
      log.warn('[secret] 加密失败:', error?.message || error);
      return null;
    }
  }

  /**
   * 解密。解不开返回空串。
   *
   * 解不开的常见原因：换了登录用户、配置从别的机器拷来、钥匙串被重置。
   * 这属于「密钥已失效」，不该回退到任何其它字段 —— 上层据此提示用户重填。
   */
  function decrypt(encoded) {
    if (typeof encoded !== 'string' || encoded.length === 0) return '';
    if (!isAvailable()) return '';
    try {
      const value = safeStorage.decryptString(Buffer.from(encoded, 'base64'));
      return typeof value === 'string' ? value : '';
    } catch (error) {
      log.warn('[secret] 解密失败（密钥可能需要重新填写）:', error?.message || error);
      return '';
    }
  }

  return { isAvailable, encrypt, decrypt };
}

module.exports = { createSecretStore };
