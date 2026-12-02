import type { Page } from '@playwright/test';

/**
 * 任務詳情抽屜「首屏可操作元件」的計數（docs/design/ui-b-p3.md §驗收）。
 *
 * 定義：抽屜（.task-drawer）內，不捲動就看得到、可以用滑鼠或鍵盤操作的元件 ——
 * 連結、按鈕、輸入框、下拉、可聚焦的欄位（tabindex ≥ 0）與 ARIA 互動角色。
 * - 「看得到」＝元件中心點沒有被捲動容器裁掉、也沒有被其他區塊蓋住（以 elementFromPoint 判斷）
 * - 巢狀的互動元件只算最外層一個（例如可聚焦的欄位裡包著的觸發鈕算同一個）
 * - 滑鼠移上去才顯示的按鈕（opacity 0）也算，因為鍵盤一樣會停在上面
 * 回傳 count＝首屏數量、total＝整個抽屜（含要捲動才看得到的）數量、labels＝首屏各元件的名稱。
 */
export async function firstScreenInteractive(
  page: Page,
): Promise<{ count: number; total: number; labels: string[] }> {
  return page.evaluate(() => {
    const drawer = document.querySelector<HTMLElement>('.task-drawer:not([data-leaving])');
    if (!drawer) return { count: -1, total: -1, labels: [] };
    const SELECTOR = [
      'a[href]',
      'button',
      'input:not([type="hidden"])',
      'select',
      'textarea',
      'summary',
      '[tabindex]:not([tabindex="-1"])',
      '[role="button"]',
      '[role="checkbox"]',
      '[role="combobox"]',
      '[role="switch"]',
      '[contenteditable="true"]',
    ].join(',');
    const rendered = [...drawer.querySelectorAll<HTMLElement>(SELECTOR)].filter((el) => {
      if (el === drawer) return false;
      if ((el as HTMLButtonElement).disabled) return false;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const r = el.getBoundingClientRect();
      return r.width >= 1 && r.height >= 1;
    });
    /** 巢狀的互動元件只留最外層 */
    const outermost = (list: HTMLElement[]) => {
      const set = new Set(list);
      return list.filter((el) => {
        for (let p = el.parentElement; p && p !== drawer; p = p.parentElement) if (set.has(p)) return false;
        return true;
      });
    };
    const all = rendered.filter((el) => {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false;
      const hit = document.elementFromPoint(x, y);
      return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
    });
    const outer = outermost(all);
    const label = (el: HTMLElement) =>
      (
        el.getAttribute('aria-label') ||
        el.getAttribute('placeholder') ||
        el.getAttribute('title') ||
        el.textContent ||
        el.tagName
      )
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 24);
    return { count: outer.length, total: outermost(rendered).length, labels: outer.map(label) };
  });
}

/** 元素是否不用捲動就看得到（中心點在視窗內，且沒有被裁掉或蓋住） */
export async function isOnFirstScreen(page: Page, selector: string): Promise<boolean> {
  return page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (y < 0 || y > window.innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === el || el.contains(hit));
  }, selector);
}
