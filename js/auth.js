/**
 * 一块游戏 (GameTogether) 全站统一会员与充值系统模块 v2.0
 * 自包含独立命名空间 CSS (.gt-*) + 自注入弹窗 DOM，7 大站点 100% 像素级一致：
 * - 登录 / 注册 / 记住邮箱 / 密码可见切换 / 密码强度检测
 * - 忘记密码（邮箱 OTP 验证码自助重置 + 60s 冷却 + 管理员微信一键复制兜底）
 * - 修改密码（含 PASSWORD_RECOVERY 自动唤起）
 * - 会员开通（微信收款码 + 32 位当日订单号服务端 RPC 验重激活）
 * - 每日免费额度服务端 RPC 原子校验（全站统一，彻底禁止前端直改表）
 * - 自动兼容全站 7 个站点的所有业务调用接口 (gtAuth / AuthState / checkMemberAndAccess / myemu)
 */
(() => {
  if (window.__GT_UNIFIED_AUTH_INIT__) return;
  window.__GT_UNIFIED_AUTH_INIT__ = true;

  const SUPABASE_URL = 'https://szeedpcuharbupkjrnob.supabase.co';
  const SUPABASE_ANON_KEY =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN6ZWVkcGN1aGFyYnVwa2pybm9iIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzI1NTY3MDAsImV4cCI6MjA4ODEzMjcwMH0.7Qhchq8-NJG_Yqpx40r2idwt9iN98Hg63cHWIZ8lMTY';
  const VIP_QR_URL = 'https://pub-1f2ba50106ed4026bd217cd777924d22.r2.dev/QR.png';
  const ADMIN_WECHAT = 'GameTogether1';

  let supabaseClient = null;
  try {
    if (window.supabase && typeof window.supabase.createClient === 'function') {
      supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    }
  } catch (err) {
    console.error('Supabase 初始化失败:', err);
  }

  let currentUser = null;
  let currentUserProfile = null;
  let isNonMemberDailyLimitReached = false;
  const authListeners = new Set();

  function notifyAuthChange() {
    authListeners.forEach((fn) => {
      try {
        fn({ user: currentUser, profile: currentUserProfile });
      } catch (e) {
        console.error(e);
      }
    });
  }

  function getTodayDateStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function getTodayCompactDateStr() {
    const d = new Date();
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  }

  function withTimeout(promise, ms = 15000) {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('请求超时，请检查网络后重试')), ms)),
    ]);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ===== 注入全站统一独立样式（零冲突、不依赖 Tailwind / FontAwesome） =====
  function injectStyles() {
    if (document.getElementById('gt-unified-auth-style')) return;
    const style = document.createElement('style');
    style.id = 'gt-unified-auth-style';
    style.textContent = `
      .gt-auth-hidden { display: none !important; }
      .gt-auth-root, .gt-auth-root *, .gt-overlay, .gt-overlay *, .gt-toast-container, .gt-toast-container * {
        box-sizing: border-box;
        font-family: Inter, "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
      }
      .gt-login-btn {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 36px;
        padding: 0 15px;
        border-radius: 999px;
        border: 1px solid rgba(59, 130, 246, 0.45);
        background: linear-gradient(135deg, #2563eb, #7c3aed);
        color: #fff;
        font-size: 13px;
        font-weight: 600;
        line-height: 1;
        cursor: pointer;
        white-space: nowrap;
        box-shadow: 0 4px 16px rgba(37, 99, 235, 0.35);
        transition: transform 0.18s ease, box-shadow 0.18s ease, filter 0.18s ease;
      }
      .gt-login-btn:hover {
        transform: translateY(-1px);
        filter: brightness(1.08);
        box-shadow: 0 6px 20px rgba(124, 58, 237, 0.45);
      }
      .gt-user-menu {
        position: relative;
        display: inline-block;
      }
      .gt-user-trigger {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        height: 38px;
        padding: 3px 12px 3px 4px;
        border-radius: 999px;
        border: 1px solid rgba(99, 130, 210, 0.42);
        background: rgba(18, 23, 36, 0.92);
        color: #f1f5f9;
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        transition: border-color 0.2s ease, background 0.2s ease, box-shadow 0.2s ease;
      }
      .gt-user-trigger:hover, .gt-user-menu.open .gt-user-trigger {
        border-color: rgba(59, 130, 246, 0.72);
        background: rgba(24, 31, 48, 0.96);
        box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.16);
      }
      .gt-user-avatar {
        width: 28px;
        height: 28px;
        border-radius: 50%;
        background: linear-gradient(135deg, #3b82f6, #8b5cf6);
        color: #fff;
        font-size: 12.5px;
        font-weight: 700;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .gt-user-name {
        max-width: 108px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: #f8fafc;
        font-weight: 600;
      }
      .gt-vip-badge {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 2px 8px;
        border-radius: 999px;
        background: rgba(245, 158, 11, 0.16);
        border: 1px solid rgba(245, 158, 11, 0.5);
        color: #fbbf24;
        font-size: 11px;
        font-weight: 700;
        line-height: 1.2;
        white-space: nowrap;
      }
      .gt-free-badge {
        padding: 2px 8px;
        border-radius: 999px;
        background: rgba(148, 163, 184, 0.14);
        border: 1px solid rgba(148, 163, 184, 0.22);
        color: #94a3b8;
        font-size: 11px;
        line-height: 1.2;
        white-space: nowrap;
      }
      .gt-user-caret {
        font-size: 10px;
        color: #94a3b8;
        transition: transform 0.2s ease;
        margin-left: 1px;
      }
      .gt-user-menu.open .gt-user-caret {
        transform: rotate(180deg);
      }
      .gt-user-dropdown {
        position: absolute;
        top: calc(100% + 10px);
        right: 0;
        width: 236px;
        padding: 10px;
        border-radius: 16px;
        background: rgba(15, 18, 28, 0.97);
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 22px 54px rgba(0, 0, 0, 0.72);
        opacity: 0;
        visibility: hidden;
        transform: translateY(-6px);
        transition: opacity 0.18s ease, transform 0.18s ease, visibility 0.18s;
        z-index: 9990;
        text-align: left;
      }
      .gt-user-menu.open .gt-user-dropdown {
        opacity: 1;
        visibility: visible;
        transform: translateY(0);
      }
      .gt-dropdown-head {
        padding: 8px 10px 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        margin-bottom: 6px;
      }
      .gt-dropdown-email {
        font-size: 13px;
        color: #f8fafc;
        font-weight: 700;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .gt-dropdown-status {
        margin-top: 5px;
        font-size: 11.5px;
        color: #94a3b8;
      }
      .gt-dropdown-status.is-vip {
        color: #fbbf24;
        font-weight: 600;
      }
      .gt-dropdown-item {
        width: 100%;
        display: flex;
        align-items: center;
        gap: 9px;
        padding: 10px 10px;
        border: none;
        border-radius: 10px;
        background: transparent;
        color: #e2e8f0;
        font-size: 13.5px;
        font-weight: 500;
        text-align: left;
        cursor: pointer;
        transition: background 0.16s ease;
      }
      .gt-dropdown-item:hover { background: rgba(255, 255, 255, 0.07); }
      .gt-dropdown-item.gt-item-vip { color: #fbbf24; font-weight: 600; }
      .gt-dropdown-item.gt-item-vip:hover { background: rgba(245, 158, 11, 0.12); }
      .gt-dropdown-item.gt-item-danger { color: #fb7185; }
      .gt-dropdown-item.gt-item-danger:hover { background: rgba(244, 63, 94, 0.12); }
      .gt-dropdown-divider {
        height: 1px;
        background: rgba(255, 255, 255, 0.08);
        margin: 6px 4px;
      }

      /* 统一弹窗层 */
      .gt-overlay {
        position: fixed;
        inset: 0;
        z-index: 99990;
        background: rgba(4, 6, 11, 0.82);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
      }
      .gt-dialog {
        position: relative;
        width: 100%;
        max-width: 420px;
        max-height: 92vh;
        overflow-y: auto;
        padding: 28px 24px 24px;
        border-radius: 20px;
        background: linear-gradient(180deg, #151924, #10131c);
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 28px 70px rgba(0, 0, 0, 0.75);
        color: #f1f5f9;
        text-align: left;
      }
      .gt-center-dialog { text-align: center; }
      .gt-close {
        position: absolute;
        top: 14px;
        right: 14px;
        width: 32px;
        height: 32px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.05);
        color: #94a3b8;
        font-size: 15px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background 0.18s ease, color 0.18s ease;
      }
      .gt-close:hover { background: rgba(255, 255, 255, 0.14); color: #fff; }
      .gt-dialog-head { text-align: center; margin-bottom: 18px; }
      .gt-dialog-badge {
        width: 54px;
        height: 54px;
        margin: 0 auto 12px;
        border-radius: 16px;
        background: linear-gradient(135deg, #2563eb, #7c3aed);
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 26px;
        box-shadow: 0 10px 26px rgba(37, 99, 235, 0.35);
      }
      .gt-badge-gold {
        background: linear-gradient(135deg, #f59e0b, #ea580c);
        box-shadow: 0 10px 26px rgba(245, 158, 11, 0.35);
      }
      .gt-dialog-title { margin: 0 0 6px; font-size: 20px; font-weight: 700; color: #fff; }
      .gt-dialog-sub { margin: 0; font-size: 12.5px; color: #94a3b8; line-height: 1.6; }
      .gt-tabs {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
        padding: 4px;
        margin-bottom: 18px;
        border-radius: 12px;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      .gt-tab {
        padding: 8px 0;
        border: none;
        border-radius: 9px;
        background: transparent;
        color: #94a3b8;
        font-size: 13.5px;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.18s ease, color 0.18s ease;
      }
      .gt-tab.active {
        background: rgba(59, 130, 246, 0.22);
        color: #fff;
        box-shadow: inset 0 0 0 1px rgba(59, 130, 246, 0.48);
      }
      .gt-form { display: flex; flex-direction: column; gap: 12px; }
      .gt-field { position: relative; }
      .gt-input {
        width: 100%;
        padding: 11px 14px;
        border-radius: 11px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(9, 11, 16, 0.76);
        color: #fff;
        font-size: 14px;
        outline: none;
        transition: border-color 0.18s ease, box-shadow 0.18s ease;
      }
      .gt-input::placeholder { color: #64748b; }
      .gt-input:focus {
        border-color: #3b82f6;
        box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.25);
      }
      .gt-input-mono {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        letter-spacing: 2px;
      }
      .gt-pwd-field .gt-input { padding-right: 42px; }
      .gt-toggle-pwd {
        position: absolute;
        right: 8px;
        top: 50%;
        transform: translateY(-50%);
        width: 30px;
        height: 30px;
        border: none;
        background: transparent;
        cursor: pointer;
        font-size: 15px;
        opacity: 0.75;
      }
      .gt-toggle-pwd:hover { opacity: 1; }
      .gt-form-row-end { display: flex; justify-content: flex-end; margin-top: -4px; }
      .gt-link, .gt-link-btn {
        border: none;
        background: transparent;
        padding: 0;
        color: #60a5fa;
        font-size: 12.5px;
        font-weight: 500;
        cursor: pointer;
        text-decoration: none;
      }
      .gt-link:hover, .gt-link-btn:hover { text-decoration: underline; }
      .gt-strength { font-size: 12px; color: #94a3b8; margin-top: -4px; padding: 0 4px; }
      .gt-btn-primary, .gt-btn-success, .gt-btn-vip, .gt-btn-muted {
        width: 100%;
        padding: 11px 16px;
        border: none;
        border-radius: 11px;
        font-size: 14px;
        font-weight: 700;
        cursor: pointer;
        transition: transform 0.16s ease, filter 0.16s ease, opacity 0.16s ease;
      }
      .gt-btn-primary { background: linear-gradient(135deg, #2563eb, #4f46e5); color: #fff; }
      .gt-btn-primary.gt-btn-reg { background: linear-gradient(135deg, #7c3aed, #ec4899); }
      .gt-btn-success { background: linear-gradient(135deg, #10b981, #059669); color: #022c22; }
      .gt-btn-vip { background: linear-gradient(135deg, #f59e0b, #ea580c); color: #fff; }
      .gt-btn-muted { background: rgba(255, 255, 255, 0.08); color: #f1f5f9; }
      .gt-btn-primary:hover:not(:disabled), .gt-btn-success:hover:not(:disabled),
      .gt-btn-vip:hover:not(:disabled), .gt-btn-muted:hover:not(:disabled) {
        filter: brightness(1.08);
        transform: translateY(-1px);
      }
      .gt-btn-primary:disabled, .gt-btn-success:disabled, .gt-btn-vip:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .gt-btn-text {
        border: none;
        background: transparent;
        color: #94a3b8;
        font-size: 13px;
        padding: 6px;
        cursor: pointer;
      }
      .gt-btn-text:hover { color: #fff; }
      .gt-switch-tip { margin: 4px 0 0; text-align: center; font-size: 12.5px; color: #94a3b8; }
      .gt-forgot-meta {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: 12px;
        color: #94a3b8;
        gap: 8px;
      }
      .gt-forgot-meta strong { color: #60a5fa; }
      .gt-wechat-card {
        margin-top: 18px;
        padding-top: 14px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        text-align: center;
      }
      .gt-wechat-label { display: block; font-size: 12px; color: #94a3b8; margin-bottom: 8px; }
      .gt-wechat-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 9px 12px;
        border-radius: 10px;
        background: rgba(9, 11, 16, 0.65);
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      .gt-wechat-id {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 14px;
        font-weight: 700;
        color: #34d399;
      }
      .gt-copy-btn {
        padding: 5px 12px;
        border: none;
        border-radius: 7px;
        background: #10b981;
        color: #022c22;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
      }
      .gt-stack-actions { display: flex; flex-direction: column; gap: 8px; margin-top: 20px; }
      .gt-row-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 18px; }

      /* 开通会员弹窗 */
      .gt-vip-dialog { max-width: 680px; padding: 0; overflow: hidden; }
      .gt-vip-layout { display: grid; grid-template-columns: 1fr 1fr; }
      .gt-vip-left { padding: 28px 26px; display: flex; flex-direction: column; justify-content: center; }
      .gt-vip-title {
        margin: 0 0 12px;
        font-size: 26px;
        font-weight: 800;
        background: linear-gradient(90deg, #fbbf24, #f97316);
        -webkit-background-clip: text;
        background-clip: text;
        color: transparent;
      }
      .gt-vip-desc { margin: 0 0 6px; font-size: 14px; color: #e2e8f0; }
      .gt-vip-tip-box {
        margin: 16px 0 22px;
        padding: 12px 14px;
        border-radius: 12px;
        background: rgba(245, 158, 11, 0.1);
        border: 1px solid rgba(245, 158, 11, 0.3);
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .gt-vip-tip-box strong { font-size: 13.5px; color: #fbbf24; }
      .gt-vip-tip-box span { font-size: 12px; color: #94a3b8; line-height: 1.5; }
      .gt-vip-right {
        background: rgba(9, 11, 16, 0.75);
        padding: 24px;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .gt-vip-qr { width: 100%; max-width: 260px; border-radius: 14px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55); }

      /* 32位订单号输入 */
      .gt-order-input {
        width: 100%;
        margin-top: 16px;
        padding: 10px 6px;
        border: none;
        border-bottom: 2px solid rgba(255, 255, 255, 0.18);
        background: transparent;
        color: #fff;
        text-align: center;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 16px;
        letter-spacing: 1px;
        outline: none;
      }
      .gt-order-input:focus { border-bottom-color: #10b981; }
      .gt-order-dots {
        display: grid;
        grid-template-columns: repeat(32, 1fr);
        gap: 3px;
        margin-top: 12px;
      }
      .gt-order-dot {
        height: 5px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.12);
        transition: background 0.15s ease;
      }
      .gt-order-dot.filled { background: #10b981; }
      .gt-order-len {
        margin: 8px 0 0;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 12px;
        color: #94a3b8;
      }

      /* 全局 Toast */
      .gt-toast-container {
        position: fixed;
        top: 76px;
        right: 18px;
        z-index: 99999;
        display: flex;
        flex-direction: column;
        gap: 8px;
        pointer-events: none;
      }
      .gt-toast {
        display: flex;
        align-items: center;
        gap: 10px;
        max-width: 340px;
        padding: 11px 16px;
        border-radius: 12px;
        background: rgba(15, 18, 28, 0.96);
        border: 1px solid rgba(255, 255, 255, 0.15);
        color: #fff;
        font-size: 13px;
        font-weight: 500;
        box-shadow: 0 12px 30px rgba(0, 0, 0, 0.55);
        transform: translateX(120%);
        opacity: 0;
        transition: transform 0.25s ease, opacity 0.25s ease;
        pointer-events: auto;
      }
      .gt-toast.show { transform: translateX(0); opacity: 1; }
      .gt-toast-icon {
        width: 20px;
        height: 20px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 12px;
        font-weight: 800;
        flex-shrink: 0;
      }
      .gt-toast-success { border-color: rgba(16, 185, 129, 0.45); }
      .gt-toast-success .gt-toast-icon { background: rgba(16, 185, 129, 0.2); color: #34d399; }
      .gt-toast-error { border-color: rgba(244, 63, 94, 0.45); }
      .gt-toast-error .gt-toast-icon { background: rgba(244, 63, 94, 0.2); color: #fb7185; }
      .gt-toast-warning { border-color: rgba(245, 158, 11, 0.45); }
      .gt-toast-warning .gt-toast-icon { background: rgba(245, 158, 11, 0.2); color: #fbbf24; }
      .gt-toast-info { border-color: rgba(59, 130, 246, 0.45); }
      .gt-toast-info .gt-toast-icon { background: rgba(59, 130, 246, 0.2); color: #60a5fa; }

      @keyframes gtShake {
        0%, 100% { transform: translateX(0); }
        20%, 60% { transform: translateX(-6px); }
        40%, 80% { transform: translateX(6px); }
      }
      .gt-shake { animation: gtShake 0.42s ease; }

      @media (max-width: 640px) {
        .gt-login-btn { padding: 0 11px; font-size: 12px; height: 32px; }
        .gt-user-trigger { height: 34px; padding: 2px 9px 2px 3px; }
        .gt-user-avatar { width: 24px; height: 24px; font-size: 11px; }
        .gt-user-name { max-width: 68px; font-size: 12px; }
        .gt-vip-layout { grid-template-columns: 1fr; }
        .gt-vip-left { padding: 22px 20px 18px; }
        .gt-vip-right { padding: 16px 20px 22px; }
        .gt-vip-qr { max-width: 210px; }
        .gt-toast-container { right: 12px; left: 12px; top: 68px; }
        .gt-toast { max-width: none; }
      }
    `;
    document.head.appendChild(style);
  }

  // ===== 注入全站统一弹窗 DOM（如果页面尚未包含） =====
  function injectModals() {
    if (document.getElementById('gtAuthOverlay')) return;
    const host = document.createElement('div');
    host.id = 'gt-unified-auth-modals';
    host.innerHTML = `
      <!-- 登录 / 注册弹窗 -->
      <div class="gt-overlay gt-auth-hidden" id="gtAuthOverlay" role="dialog" aria-modal="true" aria-label="账号登录与注册">
        <div class="gt-dialog" id="gtAuthDialog">
          <button type="button" class="gt-close" id="gtAuthClose" aria-label="关闭">✕</button>
          <div class="gt-dialog-head">
            <div class="gt-dialog-badge">🎮</div>
            <h2 class="gt-dialog-title">一块游戏 · 会员中心</h2>
            <p class="gt-dialog-sub">全站通用账号，一次开通终身无限下载</p>
          </div>
          <div class="gt-tabs">
            <button type="button" class="gt-tab active" id="gtTabLogin">登录</button>
            <button type="button" class="gt-tab" id="gtTabRegister">注册</button>
          </div>
          <form id="gtLoginForm" class="gt-form">
            <div class="gt-field">
              <input type="email" id="gtLoginEmail" name="email" autocomplete="username" placeholder="请输入电子邮箱" class="gt-input" required />
            </div>
            <div class="gt-field gt-pwd-field">
              <input type="password" id="gtLoginPassword" name="password" autocomplete="current-password" placeholder="请输入密码" class="gt-input" required />
              <button type="button" class="gt-toggle-pwd" data-target="gtLoginPassword" aria-label="切换密码可见">👁️</button>
            </div>
            <div class="gt-form-row-end">
              <a href="#" id="gtForgotLink" class="gt-link">忘记密码？</a>
            </div>
            <button type="submit" class="gt-btn-primary" id="gtLoginSubmit">立即登录</button>
            <p class="gt-switch-tip">还没有账号？<button type="button" class="gt-link-btn" id="gtSwitchToRegister">立即注册</button></p>
          </form>
          <form id="gtRegisterForm" class="gt-form gt-auth-hidden">
            <div class="gt-field">
              <input type="email" id="gtRegEmail" name="email" autocomplete="email" placeholder="请输入电子邮箱" class="gt-input" required />
            </div>
            <div class="gt-field gt-pwd-field">
              <input type="password" id="gtRegPassword" name="new-password" autocomplete="new-password" minlength="6" placeholder="请输入密码（至少 6 位）" class="gt-input" required />
              <button type="button" class="gt-toggle-pwd" data-target="gtRegPassword" aria-label="切换密码可见">👁️</button>
            </div>
            <div id="gtRegPwdStrength" class="gt-strength gt-auth-hidden">密码强度：<span id="gtRegStrengthText"></span></div>
            <div class="gt-field">
              <input type="password" id="gtRegConfirm" name="confirm-password" autocomplete="new-password" minlength="6" placeholder="请再次确认密码" class="gt-input" required />
            </div>
            <button type="submit" class="gt-btn-primary gt-btn-reg" id="gtRegSubmit">立即注册</button>
            <p class="gt-switch-tip">已有账号？<button type="button" class="gt-link-btn" id="gtSwitchToLogin">立即登录</button></p>
          </form>
        </div>
      </div>

      <!-- 忘记密码弹窗 -->
      <div class="gt-overlay gt-auth-hidden" id="gtForgotOverlay" role="dialog" aria-modal="true" aria-label="找回密码">
        <div class="gt-dialog">
          <button type="button" class="gt-close" id="gtForgotClose" aria-label="关闭">✕</button>
          <div class="gt-dialog-head">
            <div class="gt-dialog-badge">🔐</div>
            <h2 class="gt-dialog-title">找回密码</h2>
            <p class="gt-dialog-sub">输入注册邮箱获取验证码，直接在当前页面重置密码</p>
          </div>
          <form id="gtForgotStep1" class="gt-form">
            <input type="email" id="gtForgotEmail" class="gt-input" placeholder="请输入注册时的电子邮箱" required />
            <button type="submit" class="gt-btn-primary" id="gtForgotSendBtn">发送验证码</button>
          </form>
          <form id="gtForgotStep2" class="gt-form gt-auth-hidden">
            <div class="gt-forgot-meta">
              <span>已发送至：<strong id="gtForgotEmailDisplay"></strong></span>
              <button type="button" class="gt-link-btn" id="gtForgotResendBtn">重新发送</button>
            </div>
            <input type="text" id="gtForgotCode" inputmode="numeric" autocomplete="one-time-code" class="gt-input gt-input-mono" placeholder="请输入邮件中的验证码" required />
            <input type="password" id="gtForgotNewPwd" minlength="6" class="gt-input" placeholder="设置新密码（至少 6 位）" required />
            <input type="password" id="gtForgotConfirmPwd" minlength="6" class="gt-input" placeholder="确认新密码" required />
            <button type="submit" class="gt-btn-success" id="gtForgotVerifyBtn">验证并修改密码</button>
            <button type="button" class="gt-btn-text" id="gtForgotBackBtn">更换邮箱</button>
          </form>
          <div class="gt-wechat-card">
            <span class="gt-wechat-label">收不到邮件？联系管理员微信协助</span>
            <div class="gt-wechat-row">
              <span class="gt-wechat-id">${ADMIN_WECHAT}</span>
              <button type="button" class="gt-copy-btn" id="gtCopyWechatBtn">复制</button>
            </div>
          </div>
        </div>
      </div>

      <!-- 修改密码弹窗 -->
      <div class="gt-overlay gt-auth-hidden" id="gtChangePwdOverlay" role="dialog" aria-modal="true" aria-label="修改密码">
        <div class="gt-dialog">
          <button type="button" class="gt-close" id="gtChangePwdClose" aria-label="关闭">✕</button>
          <div class="gt-dialog-head">
            <div class="gt-dialog-badge">🔑</div>
            <h2 class="gt-dialog-title">修改密码</h2>
            <p class="gt-dialog-sub">请设置您的新登录密码（至少 6 位）</p>
          </div>
          <form id="gtChangePwdForm" class="gt-form">
            <input type="password" id="gtNewPassword" minlength="6" class="gt-input" placeholder="新密码（至少 6 位）" required />
            <div id="gtChangePwdStrength" class="gt-strength gt-auth-hidden">密码强度：<span id="gtChangeStrengthText"></span></div>
            <input type="password" id="gtConfirmNewPassword" minlength="6" class="gt-input" placeholder="确认新密码" required />
            <button type="submit" class="gt-btn-primary" id="gtChangePwdSubmit">确认修改</button>
          </form>
        </div>
      </div>

      <!-- 会员限制 / 专属提示弹窗 -->
      <div class="gt-overlay gt-auth-hidden" id="gtMemberOverlay" role="dialog" aria-modal="true" aria-label="会员提示">
        <div class="gt-dialog gt-center-dialog">
          <button type="button" class="gt-close" id="gtMemberClose" aria-label="关闭">✕</button>
          <div class="gt-dialog-badge gt-badge-gold">👑</div>
          <h2 class="gt-dialog-title" id="gtMemberTitle">今日免费次数已用完</h2>
          <p class="gt-dialog-sub" id="gtMemberDesc">非会员每天可免费获取 1 款游戏资源<br />开通终身会员，全站 6 大板块资源无限畅享</p>
          <div class="gt-stack-actions">
            <button type="button" class="gt-btn-vip" id="gtGotoVipBtn">👑 开通终身会员</button>
            <button type="button" class="gt-btn-text" id="gtCancelMemberBtn">暂不开通</button>
          </div>
        </div>
      </div>

      <!-- 开通会员 / 微信支付弹窗 -->
      <div class="gt-overlay gt-auth-hidden" id="gtVipOverlay" role="dialog" aria-modal="true" aria-label="开通会员">
        <div class="gt-dialog gt-vip-dialog">
          <button type="button" class="gt-close" id="gtVipClose" aria-label="关闭">✕</button>
          <div class="gt-vip-layout">
            <div class="gt-vip-left">
              <h2 class="gt-vip-title">开通终身会员</h2>
              <p class="gt-vip-desc">打赏一次，终身免费！</p>
              <p class="gt-vip-desc">全站 6 大板块资源，无限扫码下载！</p>
              <div class="gt-vip-tip-box">
                <strong>微信扫码支付</strong>
                <span>支付完成后点击下方「我已支付」，输入 32 位微信支付订单号即可秒开会员。</span>
              </div>
              <button type="button" class="gt-btn-success" id="gtPaidBtn">我已支付</button>
            </div>
            <div class="gt-vip-right">
              <img id="gtVipQrImg" src="${VIP_QR_URL}" alt="微信收款码" class="gt-vip-qr" />
            </div>
          </div>
        </div>
      </div>

      <!-- 32 位微信支付订单号验证弹窗 -->
      <div class="gt-overlay gt-auth-hidden" id="gtOrderOverlay" role="dialog" aria-modal="true" aria-label="订单号验证">
        <div class="gt-dialog gt-center-dialog" id="gtOrderDialog">
          <h2 class="gt-dialog-title">输入微信支付订单号</h2>
          <p class="gt-dialog-sub">微信 → 我 → 服务 → 钱包 → 账单 → 复制 32 位交易单号</p>
          <input type="text" id="gtOrderNumber" maxlength="32" inputmode="numeric" class="gt-order-input" placeholder="请输入 32 位订单号" />
          <div class="gt-order-dots" id="gtOrderDots"></div>
          <p class="gt-order-len" id="gtOrderLen">0 / 32</p>
          <div class="gt-row-actions">
            <button type="button" class="gt-btn-muted" id="gtCancelOrderBtn">返回</button>
            <button type="button" class="gt-btn-success" id="gtSubmitOrderBtn" disabled>验证并开通</button>
          </div>
        </div>
      </div>

      <!-- 全局 Toast 容器 -->
      <div class="gt-toast-container" id="gtToastContainer" aria-live="polite"></div>
    `;
    document.body.appendChild(host);
  }

  // ===== Toast =====
  window.showToast = function showToast(msg, type = 'info') {
    let container = document.getElementById('gtToastContainer');
    if (!container) {
      injectStyles();
      injectModals();
      container = document.getElementById('gtToastContainer');
    }
    if (!container) return;
    const icons = { success: '✓', error: '✕', warning: '!', info: 'i' };
    const toast = document.createElement('div');
    toast.className = `gt-toast gt-toast-${type}`;
    toast.innerHTML = `<span class="gt-toast-icon">${icons[type] || 'i'}</span><span class="gt-toast-msg">${escapeHtml(msg)}</span>`;
    container.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('show'));
    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 260);
    }, 3200);
  };

  function shakeEl(el) {
    if (!el) return;
    el.classList.remove('gt-shake');
    void el.offsetWidth;
    el.classList.add('gt-shake');
    setTimeout(() => el.classList.remove('gt-shake'), 480);
  }

  function hideEl(el) {
    if (!el) return;
    el.classList.add('gt-auth-hidden');
    el.classList.add('hidden');
  }

  function showEl(el) {
    if (!el) return;
    el.classList.remove('gt-auth-hidden');
    el.classList.remove('hidden');
  }

  function openOverlay(id) {
    const el = document.getElementById(id);
    if (!el) return;
    showEl(el);
    document.body.style.overflow = 'hidden';
  }

  function hasOtherVisibleModal() {
    const gtOpen = Array.from(document.querySelectorAll('.gt-overlay')).some(
      (el) => !el.classList.contains('gt-auth-hidden') && !el.classList.contains('hidden')
    );
    if (gtOpen) return true;
    return Array.from(document.querySelectorAll('.modal-backdrop')).some(
      (el) => !el.classList.contains('hidden') && !el.closest('.hidden') && el.offsetParent !== null
    );
  }

  function closeOverlay(id) {
    const el = document.getElementById(id);
    if (!el) return;
    hideEl(el);
    if (!hasOtherVisibleModal()) {
      document.body.style.overflow = '';
    }
  }

  function bindPasswordStrength(inputId, wrapId, indicatorId) {
    const input = document.getElementById(inputId);
    const wrap = document.getElementById(wrapId);
    const indicator = document.getElementById(indicatorId);
    if (!input || !wrap || !indicator) return;
    input.addEventListener('input', () => {
      const val = input.value;
      if (!val) {
        hideEl(wrap);
        return;
      }
      showEl(wrap);
      let score = 0;
      if (val.length >= 6) score++;
      if (val.length >= 10) score++;
      if (/[A-Z]/.test(val) && /[a-z]/.test(val)) score++;
      if (/\d/.test(val)) score++;
      if (/[^A-Za-z0-9]/.test(val)) score++;
      if (score <= 1) {
        indicator.textContent = '弱';
        indicator.style.color = '#f43f5e';
      } else if (score <= 3) {
        indicator.textContent = '中';
        indicator.style.color = '#f59e0b';
      } else {
        indicator.textContent = '强 ✓';
        indicator.style.color = '#10b981';
      }
    });
  }

  // ===== 弹窗控制 =====
  function switchToLogin() {
    document.getElementById('gtTabLogin')?.classList.add('active');
    document.getElementById('gtTabRegister')?.classList.remove('active');
    showEl(document.getElementById('gtLoginForm'));
    hideEl(document.getElementById('gtRegisterForm'));
  }

  function switchToRegister() {
    document.getElementById('gtTabRegister')?.classList.add('active');
    document.getElementById('gtTabLogin')?.classList.remove('active');
    showEl(document.getElementById('gtRegisterForm'));
    hideEl(document.getElementById('gtLoginForm'));
  }

  function openAuthModal() {
    const saved = localStorage.getItem('gt_last_email');
    const emailEl = document.getElementById('gtLoginEmail');
    if (saved && emailEl && !emailEl.value) emailEl.value = saved;
    switchToLogin();
    openOverlay('gtAuthOverlay');
    setTimeout(() => (emailEl?.value ? document.getElementById('gtLoginPassword')?.focus() : emailEl?.focus()), 50);
  }

  function closeAuthModal() {
    closeOverlay('gtAuthOverlay');
    document.getElementById('gtLoginForm')?.reset();
    document.getElementById('gtRegisterForm')?.reset();
    hideEl(document.getElementById('gtRegPwdStrength'));
  }

  let forgotTargetEmail = '';
  let forgotResendTimer = null;

  function clearForgotCooldown() {
    clearInterval(forgotResendTimer);
    forgotResendTimer = null;
    const btn = document.getElementById('gtForgotResendBtn');
    if (btn) {
      btn.disabled = false;
      btn.textContent = '重新发送';
    }
  }

  function startForgotCooldown() {
    clearForgotCooldown();
    const btn = document.getElementById('gtForgotResendBtn');
    if (!btn) return;
    let sec = 60;
    btn.disabled = true;
    btn.textContent = `${sec}s 后重发`;
    forgotResendTimer = setInterval(() => {
      sec--;
      if (sec <= 0) clearForgotCooldown();
      else btn.textContent = `${sec}s 后重发`;
    }, 1000);
  }

  function openForgotModal() {
    clearForgotCooldown();
    forgotTargetEmail = '';
    showEl(document.getElementById('gtForgotStep1'));
    hideEl(document.getElementById('gtForgotStep2'));
    document.getElementById('gtForgotStep1')?.reset();
    document.getElementById('gtForgotStep2')?.reset();
    const saved = localStorage.getItem('gt_last_email');
    const input = document.getElementById('gtForgotEmail');
    if (saved && input) input.value = saved;
    openOverlay('gtForgotOverlay');
  }

  function closeForgotModal() {
    clearForgotCooldown();
    closeOverlay('gtForgotOverlay');
  }

  async function sendRecoveryCode(email, btn, origText) {
    if (!supabaseClient) {
      window.showToast('系统离线，请稍后重试', 'error');
      return false;
    }
    btn.disabled = true;
    btn.textContent = '发送中...';
    try {
      const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin + window.location.pathname,
      });
      if (error) {
        let msg = error.message || '发送失败';
        if (msg.includes('rate limit') || msg.includes('seconds')) msg = '发送过于频繁，请稍后再试';
        else if (msg.includes('Invalid email')) msg = '邮箱格式不正确';
        window.showToast(msg, 'error');
        return false;
      }
      window.showToast('验证码已发送，请查收邮箱（注意垃圾箱）', 'success');
      return true;
    } catch {
      window.showToast('发送失败，请稍后重试', 'error');
      return false;
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  function openChangePwdModal() {
    document.getElementById('gtChangePwdForm')?.reset();
    hideEl(document.getElementById('gtChangePwdStrength'));
    openOverlay('gtChangePwdOverlay');
  }

  function closeChangePwdModal() {
    closeOverlay('gtChangePwdOverlay');
  }

  function openMemberLimitModal(customDesc, customTitle) {
    const titleEl = document.getElementById('gtMemberTitle');
    const descEl = document.getElementById('gtMemberDesc');
    if (titleEl) titleEl.textContent = customTitle || '今日免费次数已用完';
    if (descEl) {
      descEl.innerHTML = customDesc
        ? escapeHtml(customDesc)
        : '非会员每天可免费获取 1 款游戏资源<br />开通终身会员，全站 6 大板块资源无限畅享';
    }
    openOverlay('gtMemberOverlay');
  }

  function closeMemberLimitModal() {
    closeOverlay('gtMemberOverlay');
  }

  function openVipModal() {
    const img = document.getElementById('gtVipQrImg');
    if (img && !img.getAttribute('src')) img.src = VIP_QR_URL;
    openOverlay('gtVipOverlay');
  }

  function closeVipModal() {
    closeOverlay('gtVipOverlay');
  }

  function openOrderModal() {
    const input = document.getElementById('gtOrderNumber');
    const lenEl = document.getElementById('gtOrderLen');
    const submitBtn = document.getElementById('gtSubmitOrderBtn');
    const dotsWrap = document.getElementById('gtOrderDots');
    if (dotsWrap && !dotsWrap.children.length) {
      dotsWrap.innerHTML = Array.from({ length: 32 }, () => '<span class="gt-order-dot"></span>').join('');
    }
    if (input) input.value = '';
    if (lenEl) lenEl.textContent = '0 / 32';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '验证并开通';
    }
    dotsWrap?.querySelectorAll('.gt-order-dot').forEach((d) => d.classList.remove('filled'));
    openOverlay('gtOrderOverlay');
    setTimeout(() => input?.focus(), 60);
  }

  function closeOrderModal() {
    closeOverlay('gtOrderOverlay');
  }

  // ===== 导航栏统一用户胶囊（自动兼容 #auth-section 与 #authSection） =====
  function getAuthContainer() {
    return document.getElementById('auth-section') || document.getElementById('authSection');
  }

  function updateAuthUI() {
    const section = getAuthContainer();
    if (!section) {
      notifyAuthChange();
      return;
    }
    section.classList.add('gt-auth-root');

    if (!currentUser) {
      section.innerHTML = `
        <button type="button" class="gt-login-btn" id="gtLoginBtn">
          <span>👤</span>
          <span>登录 / 会员</span>
        </button>
      `;
      document.getElementById('gtLoginBtn')?.addEventListener('click', openAuthModal);
      notifyAuthChange();
      return;
    }

    const email = currentUser.email || '';
    const name = email.split('@')[0] || '用户';
    const initial = name.charAt(0).toUpperCase();
    const isMember = currentUserProfile?.is_member === true;

    section.innerHTML = `
      <div class="gt-user-menu" id="gtUserMenu">
        <button type="button" class="gt-user-trigger" id="gtUserTrigger" aria-expanded="false">
          <span class="gt-user-avatar">${escapeHtml(initial)}</span>
          <span class="gt-user-name">${escapeHtml(name)}</span>
          ${isMember ? '<span class="gt-vip-badge" title="终身会员">👑 VIP</span>' : '<span class="gt-free-badge">免费</span>'}
          <span class="gt-user-caret">▾</span>
        </button>
        <div class="gt-user-dropdown" id="gtUserDropdown">
          <div class="gt-dropdown-head">
            <div class="gt-dropdown-email">${escapeHtml(email)}</div>
            <div class="gt-dropdown-status ${isMember ? 'is-vip' : ''}">
              ${isMember ? '👑 终身会员 · 全站无限下载' : '免费账号 · 每日限领 1 款'}
            </div>
          </div>
          ${!isMember ? '<button type="button" class="gt-dropdown-item gt-item-vip" id="gtMenuVipBtn">👑 开通终身会员</button>' : ''}
          <button type="button" class="gt-dropdown-item" id="gtMenuChangePwdBtn">🔑 修改密码</button>
          <div class="gt-dropdown-divider"></div>
          <button type="button" class="gt-dropdown-item gt-item-danger" id="gtMenuLogoutBtn">🚪 退出登录</button>
        </div>
      </div>
    `;

    const menu = document.getElementById('gtUserMenu');
    const trigger = document.getElementById('gtUserTrigger');
    trigger?.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = menu.classList.toggle('open');
      trigger.setAttribute('aria-expanded', String(open));
    });

    document.getElementById('gtMenuVipBtn')?.addEventListener('click', () => {
      menu?.classList.remove('open');
      openVipModal();
    });
    document.getElementById('gtMenuChangePwdBtn')?.addEventListener('click', () => {
      menu?.classList.remove('open');
      openChangePwdModal();
    });
    document.getElementById('gtMenuLogoutBtn')?.addEventListener('click', async () => {
      menu?.classList.remove('open');
      if (supabaseClient) await supabaseClient.auth.signOut();
      currentUser = null;
      currentUserProfile = null;
      isNonMemberDailyLimitReached = false;
      updateAuthUI();
      window.showToast('已退出登录', 'info');
    });

    notifyAuthChange();
  }

  // ===== Supabase 数据读取 =====
  function syncDailyLimitFlag() {
    if (!currentUser || !currentUserProfile || currentUserProfile.is_member === true) {
      isNonMemberDailyLimitReached = false;
      return;
    }
    const todayIso = getTodayDateStr();
    const todayCompact = getTodayCompactDateStr();
    const d = currentUserProfile.daily_download_date;
    const gid = currentUserProfile.daily_download_game_id;
    const cnt = currentUserProfile.daily_download_count || 0;
    isNonMemberDailyLimitReached = Boolean((d === todayIso || d === todayCompact) && (cnt >= 1 || (gid !== null && gid !== '')));
  }

  async function fetchUserProfile() {
    if (!currentUser || !supabaseClient) {
      currentUserProfile = null;
      syncDailyLimitFlag();
      return;
    }
    try {
      const { data, error } = await supabaseClient
        .from('GameTogether')
        .select('*')
        .eq('id', currentUser.id)
        .single();
      currentUserProfile = !error && data ? data : { is_member: false };
    } catch {
      currentUserProfile = { is_member: false };
    }
    syncDailyLimitFlag();
  }

  async function checkAuthStatus() {
    if (!supabaseClient) {
      updateAuthUI();
      return;
    }
    try {
      const {
        data: { session },
        error,
      } = await supabaseClient.auth.getSession();
      if (error || !session) {
        currentUser = null;
        currentUserProfile = null;
        isNonMemberDailyLimitReached = false;
        updateAuthUI();
        return;
      }
      currentUser = session.user;
      await fetchUserProfile();
      updateAuthUI();
    } catch {
      currentUser = null;
      currentUserProfile = null;
      isNonMemberDailyLimitReached = false;
      updateAuthUI();
    }
  }

  // ===== 服务端安全 RPC：每日免费额度校验 =====
  function isGameUnlocked(gameId) {
    if (!currentUser || !currentUserProfile) return false;
    if (currentUserProfile.is_member === true) return true;
    const today = getTodayDateStr();
    return (
      currentUserProfile.daily_download_date === today &&
      currentUserProfile.daily_download_game_id &&
      String(currentUserProfile.daily_download_game_id) === String(gameId)
    );
  }

  async function checkDownloadAccess(gameId) {
    if (!currentUser) {
      window.showToast('请先登录后再获取资源', 'warning');
      openAuthModal();
      return false;
    }
    if (currentUserProfile?.is_member === true) return true;
    if (!supabaseClient) {
      window.showToast('系统离线，请稍后再试', 'error');
      return false;
    }

    const gameKey = String(gameId);
    try {
      const { data: rpcRes, error } = await withTimeout(
        supabaseClient.rpc('check_and_consume_download', { p_game_id: gameKey })
      );
      if (error || !rpcRes) {
        window.showToast('查询下载额度失败，请稍后重试', 'error');
        return false;
      }
      if (rpcRes.is_member === true) {
        currentUserProfile = { ...(currentUserProfile || {}), is_member: true };
        isNonMemberDailyLimitReached = false;
        updateAuthUI();
        return true;
      }
      if (!rpcRes.allowed) {
        if (rpcRes.reason === 'limit_reached') {
          isNonMemberDailyLimitReached = true;
          openMemberLimitModal();
        } else {
          window.showToast(rpcRes.message || '下载校验失败，请稍后重试', 'error');
        }
        return false;
      }
      currentUserProfile = {
        ...(currentUserProfile || {}),
        daily_download_count: 1,
        daily_download_date: rpcRes.daily_download_date || getTodayDateStr(),
        daily_download_game_id: rpcRes.daily_download_game_id || gameKey,
      };
      isNonMemberDailyLimitReached = true;
      if (rpcRes.used_free_quota) {
        window.showToast('已使用今日免费名额（开通会员可享全站无限获取）', 'info');
      }
      notifyAuthChange();
      return true;
    } catch (err) {
      console.error('下载额度校验失败:', err);
      window.showToast(err?.message || '网络异常，请稍后重试', 'error');
      return false;
    }
  }

  // ===== 表单处理 =====
  async function handleLoginSubmit(e) {
    e.preventDefault();
    if (!supabaseClient) {
      window.showToast('系统离线，请稍后再试', 'error');
      return;
    }
    const btn = document.getElementById('gtLoginSubmit');
    const email = document.getElementById('gtLoginEmail').value.trim();
    const password = document.getElementById('gtLoginPassword').value;
    btn.disabled = true;
    btn.textContent = '登录中...';
    try {
      const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
      if (error) throw error;
      localStorage.setItem('gt_last_email', data.user?.email || email);
      currentUser = data.user;
      await fetchUserProfile();
      updateAuthUI();
      closeAuthModal();
      window.showToast('登录成功', 'success');
    } catch (err) {
      let msg = err?.message || '登录失败';
      if (msg.includes('Invalid login credentials')) msg = '邮箱或密码错误';
      else if (msg.includes('Email not confirmed')) msg = '请先前往邮箱完成验证后再登录';
      window.showToast(msg, 'error');
      shakeEl(document.getElementById('gtAuthDialog'));
    } finally {
      btn.disabled = false;
      btn.textContent = '立即登录';
    }
  }

  async function handleRegisterSubmit(e) {
    e.preventDefault();
    if (!supabaseClient) {
      window.showToast('系统离线，请稍后再试', 'error');
      return;
    }
    const email = document.getElementById('gtRegEmail').value.trim().toLowerCase();
    const pwd = document.getElementById('gtRegPassword').value;
    const confirm = document.getElementById('gtRegConfirm').value;
    if (!email) { window.showToast('请输入邮箱地址', 'error'); return; }
    if (pwd.length < 6) { window.showToast('密码至少需要 6 位', 'error'); shakeEl(document.getElementById('gtAuthDialog')); return; }
    if (pwd !== confirm) { window.showToast('两次输入的密码不一致', 'error'); shakeEl(document.getElementById('gtAuthDialog')); return; }

    const btn = document.getElementById('gtRegSubmit');
    btn.disabled = true;
    btn.textContent = '注册中...';
    try {
      const { error } = await supabaseClient.auth.signUp({ email, password: pwd });
      if (error) {
        let msg = error.message || '注册失败';
        if (msg.includes('already registered')) {
          msg = '该邮箱已注册，请直接登录';
          switchToLogin();
        } else if (msg.includes('rate limit')) msg = '操作过于频繁，请稍后再试';
        else if (msg.includes('Invalid email')) msg = '邮箱格式不正确';
        window.showToast(msg, 'error');
        shakeEl(document.getElementById('gtAuthDialog'));
        return;
      }
      localStorage.setItem('gt_last_email', email);
      window.showToast('注册成功！请查收验证邮件后登录', 'success');
      document.getElementById('gtRegisterForm')?.reset();
      switchToLogin();
      const loginEmailEl = document.getElementById('gtLoginEmail');
      if (loginEmailEl) loginEmailEl.value = email;
    } catch {
      window.showToast('注册失败，请稍后重试', 'error');
      shakeEl(document.getElementById('gtAuthDialog'));
    } finally {
      btn.disabled = false;
      btn.textContent = '立即注册';
    }
  }

  async function handleChangePwdSubmit(e) {
    e.preventDefault();
    if (!supabaseClient) { window.showToast('系统离线', 'error'); return; }
    const newPwd = document.getElementById('gtNewPassword').value;
    const confirmPwd = document.getElementById('gtConfirmNewPassword').value;
    if (newPwd.length < 6) { window.showToast('新密码至少需要 6 位', 'error'); return; }
    if (newPwd !== confirmPwd) { window.showToast('两次输入的新密码不一致', 'error'); return; }
    const btn = document.getElementById('gtChangePwdSubmit');
    btn.disabled = true;
    btn.textContent = '提交中...';
    try {
      const { error } = await supabaseClient.auth.updateUser({ password: newPwd });
      if (error) throw error;
      if (window.location.hash && (window.location.hash.includes('type=recovery') || window.location.hash.includes('access_token'))) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      window.showToast('密码修改成功', 'success');
      closeChangePwdModal();
    } catch (err) {
      window.showToast('修改失败：' + (err?.message || '请稍后重试'), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '确认修改';
    }
  }

  async function handleOrderSubmit() {
    if (!currentUser) {
      window.showToast('请先登录账号', 'warning');
      closeOrderModal();
      openAuthModal();
      return;
    }
    const input = document.getElementById('gtOrderNumber');
    const submitBtn = document.getElementById('gtSubmitOrderBtn');
    const dialog = document.getElementById('gtOrderDialog');
    const orderNo = (input?.value || '').trim();

    if (!/^\d{32}$/.test(orderNo) || orderNo.substring(10, 18) !== getTodayCompactDateStr()) {
      window.showToast('订单号无效，请核对当日 32 位微信支付订单号', 'error');
      shakeEl(dialog);
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = '验证中...';
    try {
      const { data: rpcRes, error } = await withTimeout(
        supabaseClient.rpc('activate_vip_by_order', { p_order_id: orderNo })
      );
      if (error) throw error;
      if (!rpcRes?.ok) {
        window.showToast(rpcRes?.message || '该订单号无效或已被使用', 'error');
        shakeEl(dialog);
        submitBtn.disabled = false;
        submitBtn.textContent = '验证并开通';
        return;
      }

      currentUserProfile = { ...(currentUserProfile || {}), is_member: true, order_id: orderNo };
      isNonMemberDailyLimitReached = false;
      window.showToast('🎉 终身会员开通成功！全站资源已无限解锁', 'success');
      closeOrderModal();
      updateAuthUI();
    } catch (err) {
      window.showToast('验证失败：' + (err?.message || '请稍后重试'), 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = '验证并开通';
    }
  }

  // ===== 兼容全部 7 个站点的统一对外 API =====
  window.gtAuth = {
    getUser: () => currentUser,
    getProfile: () => currentUserProfile,
    getSupabase: () => supabaseClient,
    isMember: () => currentUserProfile?.is_member === true,
    isGameUnlocked,
    checkDownloadAccess,
    openAuthModal,
    openVipModal,
    openMemberLimitModal,
    onAuthChange: (cb) => {
      if (typeof cb === 'function') authListeners.add(cb);
      return () => authListeners.delete(cb);
    },
  };

  // 兼容 mygame-static
  window.AuthState = {
    get supabase() {
      return supabaseClient;
    },
    getUser: () => currentUser,
    getProfile: () => currentUserProfile,
    getSupabase: () => supabaseClient,
    openAuthModal,
    openLimitModal: () => openMemberLimitModal(),
    openPaymentModal: openVipModal,
  };

  // 兼容 myacg / mymod
  window.checkMemberAndAccess = function checkMemberAndAccess() {
    if (!currentUser) {
      window.showToast('请先登录', 'warning');
      openAuthModal();
      return false;
    }
    if (currentUserProfile?.is_member !== true) {
      openMemberLimitModal('开通终身会员后，全站资源无限畅享与下载', '会员专属资源');
      return false;
    }
    return true;
  };

  // 兼容 myemu
  window.openAuthModal = openAuthModal;
  window.openVIPModal = openVipModal;
  window.openMemberRequiredModal = (msg) => openMemberLimitModal(msg, '会员专属特权');
  window.canViewGameDetail = function canViewGameDetail() {
    if (!currentUser) return { allowed: false, message: '请先登录', requireLogin: true };
    if (currentUserProfile?.is_member === true) return { allowed: true, message: '' };
    if (isNonMemberDailyLimitReached) {
      return {
        allowed: false,
        message: '非会员每日只可使用一个游戏资源，开通会员全站资源终身畅享',
        requireMember: true,
      };
    }
    return { allowed: true, message: '' };
  };
  window.canLaunchGame = async function canLaunchGame(gameId) {
    if (!currentUser) return { allowed: false, message: '请先登录', requireLogin: true };
    if (currentUserProfile?.is_member === true) return { allowed: true, message: '' };
    try {
      const { data: rpcRes, error } = await withTimeout(
        supabaseClient.rpc('check_and_consume_download', { p_game_id: `myemu:${gameId}` })
      );
      if (error || !rpcRes) return { allowed: false, message: '查询额度失败，请稍后重试', requireMember: false };
      if (rpcRes.is_member) {
        currentUserProfile = { ...(currentUserProfile || {}), is_member: true };
        isNonMemberDailyLimitReached = false;
        updateAuthUI();
        return { allowed: true, message: '' };
      }
      if (rpcRes.allowed) {
        isNonMemberDailyLimitReached = true;
        return { allowed: true, message: '' };
      }
      if (rpcRes.reason === 'limit_reached') {
        isNonMemberDailyLimitReached = true;
        return {
          allowed: false,
          message: '非会员每日只可使用一个游戏资源，请开通会员，享受全站终身无限畅享',
          requireMember: true,
        };
      }
      return { allowed: false, message: rpcRes.message || '系统错误', requireMember: false };
    } catch {
      return { allowed: false, message: '系统错误', requireMember: false };
    }
  };
  window.handleGameLaunch = async function handleGameLaunch(launchGameFn, game) {
    const result = await window.canLaunchGame(game.id);
    if (!result.allowed) {
      if (result.requireLogin) openAuthModal();
      else if (result.requireMember) window.openMemberRequiredModal(result.message);
      else window.showToast(result.message, 'warning');
      return false;
    }
    launchGameFn(game);
    return true;
  };

  // ===== 初始化绑定 =====
  function init() {
    injectStyles();
    injectModals();

    document.addEventListener('click', (e) => {
      const menu = document.getElementById('gtUserMenu');
      if (menu && !menu.contains(e.target)) {
        menu.classList.remove('open');
        document.getElementById('gtUserTrigger')?.setAttribute('aria-expanded', 'false');
      }
    });

    document.getElementById('gtAuthClose')?.addEventListener('click', closeAuthModal);
    document.getElementById('gtAuthOverlay')?.addEventListener('click', (e) => {
      if (e.target.id === 'gtAuthOverlay') closeAuthModal();
    });
    document.getElementById('gtTabLogin')?.addEventListener('click', switchToLogin);
    document.getElementById('gtTabRegister')?.addEventListener('click', switchToRegister);
    document.getElementById('gtSwitchToRegister')?.addEventListener('click', switchToRegister);
    document.getElementById('gtSwitchToLogin')?.addEventListener('click', switchToLogin);
    document.getElementById('gtLoginForm')?.addEventListener('submit', handleLoginSubmit);
    document.getElementById('gtRegisterForm')?.addEventListener('submit', handleRegisterSubmit);

    document.querySelectorAll('.gt-toggle-pwd').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = document.getElementById(btn.dataset.target);
        if (!target) return;
        const show = target.type === 'password';
        target.type = show ? 'text' : 'password';
        btn.textContent = show ? '🙈' : '👁️';
      });
    });

    bindPasswordStrength('gtRegPassword', 'gtRegPwdStrength', 'gtRegStrengthText');
    bindPasswordStrength('gtNewPassword', 'gtChangePwdStrength', 'gtChangeStrengthText');

    document.getElementById('gtForgotLink')?.addEventListener('click', (e) => {
      e.preventDefault();
      closeAuthModal();
      openForgotModal();
    });
    document.getElementById('gtForgotClose')?.addEventListener('click', closeForgotModal);
    document.getElementById('gtForgotOverlay')?.addEventListener('click', (e) => {
      if (e.target.id === 'gtForgotOverlay') closeForgotModal();
    });
    document.getElementById('gtCopyWechatBtn')?.addEventListener('click', () => {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(ADMIN_WECHAT).then(
          () => window.showToast(`已复制管理员微信：${ADMIN_WECHAT}`, 'success'),
          () => window.showToast(`管理员微信：${ADMIN_WECHAT}`, 'info')
        );
      } else {
        window.showToast(`管理员微信：${ADMIN_WECHAT}`, 'info');
      }
    });
    document.getElementById('gtForgotStep1')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = document.getElementById('gtForgotEmail').value.trim().toLowerCase();
      if (!email) { window.showToast('请输入注册邮箱', 'error'); return; }
      const ok = await sendRecoveryCode(email, document.getElementById('gtForgotSendBtn'), '发送验证码');
      if (ok) {
        forgotTargetEmail = email;
        document.getElementById('gtForgotEmailDisplay').textContent = email;
        hideEl(document.getElementById('gtForgotStep1'));
        showEl(document.getElementById('gtForgotStep2'));
        startForgotCooldown();
        document.getElementById('gtForgotCode')?.focus();
      }
    });
    document.getElementById('gtForgotResendBtn')?.addEventListener('click', async () => {
      const btn = document.getElementById('gtForgotResendBtn');
      if (!forgotTargetEmail || btn.disabled) return;
      const ok = await sendRecoveryCode(forgotTargetEmail, btn, '重新发送');
      if (ok) startForgotCooldown();
    });
    document.getElementById('gtForgotBackBtn')?.addEventListener('click', () => {
      clearForgotCooldown();
      hideEl(document.getElementById('gtForgotStep2'));
      showEl(document.getElementById('gtForgotStep1'));
    });
    document.getElementById('gtForgotStep2')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!supabaseClient) { window.showToast('系统离线，请稍后重试', 'error'); return; }
      const token = document.getElementById('gtForgotCode').value.trim();
      const newPwd = document.getElementById('gtForgotNewPwd').value;
      const confirmPwd = document.getElementById('gtForgotConfirmPwd').value;
      if (!token) { window.showToast('请输入邮件中的验证码', 'error'); return; }
      if (newPwd.length < 6) { window.showToast('新密码至少需要 6 位', 'error'); return; }
      if (newPwd !== confirmPwd) { window.showToast('两次输入的密码不一致', 'error'); return; }
      const btn = document.getElementById('gtForgotVerifyBtn');
      btn.disabled = true;
      btn.textContent = '验证中...';
      try {
        const { data, error: verifyErr } = await supabaseClient.auth.verifyOtp({
          email: forgotTargetEmail,
          token,
          type: 'recovery',
        });
        if (verifyErr) {
          let msg = verifyErr.message || '验证码无效';
          if (msg.includes('expired') || msg.includes('invalid') || msg.includes('Token')) {
            msg = '验证码无效或已过期，请核对或重新发送';
          }
          window.showToast(msg, 'error');
          return;
        }
        const { error: updateErr } = await supabaseClient.auth.updateUser({ password: newPwd });
        if (updateErr) {
          let msg = updateErr.message || '修改失败';
          if (msg.includes('same as the old password')) msg = '新密码不能与旧密码相同';
          window.showToast('密码修改失败：' + msg, 'error');
          return;
        }
        if (data?.user) {
          currentUser = data.user;
          await fetchUserProfile();
          updateAuthUI();
        }
        window.showToast('密码重置成功！已为您自动登录', 'success');
        closeForgotModal();
      } catch {
        window.showToast('重置失败，请稍后重试', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '验证并修改密码';
      }
    });

    document.getElementById('gtChangePwdClose')?.addEventListener('click', closeChangePwdModal);
    document.getElementById('gtChangePwdOverlay')?.addEventListener('click', (e) => {
      if (e.target.id === 'gtChangePwdOverlay') closeChangePwdModal();
    });
    document.getElementById('gtChangePwdForm')?.addEventListener('submit', handleChangePwdSubmit);

    document.getElementById('gtMemberClose')?.addEventListener('click', closeMemberLimitModal);
    document.getElementById('gtCancelMemberBtn')?.addEventListener('click', closeMemberLimitModal);
    document.getElementById('gtMemberOverlay')?.addEventListener('click', (e) => {
      if (e.target.id === 'gtMemberOverlay') closeMemberLimitModal();
    });
    document.getElementById('gtGotoVipBtn')?.addEventListener('click', () => {
      closeMemberLimitModal();
      openVipModal();
    });

    document.getElementById('gtVipClose')?.addEventListener('click', closeVipModal);
    document.getElementById('gtVipOverlay')?.addEventListener('click', (e) => {
      if (e.target.id === 'gtVipOverlay') closeVipModal();
    });
    document.getElementById('gtPaidBtn')?.addEventListener('click', () => {
      closeVipModal();
      openOrderModal();
    });

    const orderInput = document.getElementById('gtOrderNumber');
    orderInput?.addEventListener('input', (e) => {
      const val = e.target.value.replace(/\D/g, '').slice(0, 32);
      orderInput.value = val;
      const lenEl = document.getElementById('gtOrderLen');
      if (lenEl) lenEl.textContent = `${val.length} / 32`;
      document.querySelectorAll('#gtOrderDots .gt-order-dot').forEach((dot, i) => {
        dot.classList.toggle('filled', i < val.length);
      });
      const submitBtn = document.getElementById('gtSubmitOrderBtn');
      if (submitBtn) submitBtn.disabled = val.length !== 32;
    });
    document.getElementById('gtCancelOrderBtn')?.addEventListener('click', closeOrderModal);
    document.getElementById('gtOrderOverlay')?.addEventListener('click', (e) => {
      if (e.target.id === 'gtOrderOverlay') closeOrderModal();
    });
    document.getElementById('gtSubmitOrderBtn')?.addEventListener('click', handleOrderSubmit);

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const overlays = [
        'gtOrderOverlay',
        'gtVipOverlay',
        'gtMemberOverlay',
        'gtChangePwdOverlay',
        'gtForgotOverlay',
        'gtAuthOverlay',
      ];
      for (const id of overlays) {
        const el = document.getElementById(id);
        if (el && !el.classList.contains('gt-auth-hidden') && !el.classList.contains('hidden')) {
          closeOverlay(id);
          e.stopPropagation();
          return;
        }
      }
    });

    if (supabaseClient) {
      supabaseClient.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY') {
          setTimeout(async () => {
            if (session?.user) {
              currentUser = session.user;
              await fetchUserProfile();
              updateAuthUI();
            }
            openChangePwdModal();
            window.showToast('验证通过，请设置您的新密码', 'info');
          }, 0);
        }
      });
    }

    checkAuthStatus();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
