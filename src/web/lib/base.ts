/**
 * 部署在子路徑時的網址前綴（例如 nginx 的 /easytasks/）。
 * 由 vite.config.ts 依 .env 的 BASE_PATH 設定 `base`，建置後 import.meta.env.BASE_URL 為 "/easytasks/"；
 * 掛在根目錄時為 "/"。這裡統一去掉結尾斜線：根目錄 → ""，子路徑 → "/easytasks"。
 */
export const BASE_PATH: string = (import.meta.env?.BASE_URL ?? '/').replace(/\/+$/, '');

/** 後端 API 網址：apiUrl('/tasks') → "/easytasks/api/tasks" */
export const apiUrl = (path: string): string => `${BASE_PATH}/api${path}`;

/** 路由路徑 → 瀏覽器實際網址（加上前綴）：withBase('/login') → "/easytasks/login" */
export const withBase = (routePath: string): string => `${BASE_PATH}${routePath}`;

/** 瀏覽器網址 → 路由路徑（去掉前綴）：stripBase('/easytasks/me') → "/me" */
export function stripBase(pathname: string): string {
  if (!BASE_PATH) return pathname;
  if (pathname === BASE_PATH) return '/';
  return pathname.startsWith(`${BASE_PATH}/`) ? pathname.slice(BASE_PATH.length) : pathname;
}

/**
 * 確保交給 router 的是「路由路徑」：若誤傳了含前綴的瀏覽器網址（/easytasks/me?x=1），去掉前綴。
 * router 有 basename，會自己再加一次前綴；沒去掉就會變成 /easytasks/easytasks/... 而找不到頁面。
 */
export function toRoutePath(to: string): string {
  if (!BASE_PATH || !to.startsWith(BASE_PATH)) return to;
  const rest = to.slice(BASE_PATH.length);
  if (rest === '') return '/';
  if (rest.startsWith('/')) return rest;
  if (rest.startsWith('?') || rest.startsWith('#')) return `/${rest}`;
  return to; // 例如 /easytasks2：只是開頭相同，不是前綴
}
