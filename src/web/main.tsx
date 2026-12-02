// 全域樣式必須最先載入：Tailwind 的 @layer 順序宣告要排在任何 feature CSS 之前，
// 否則 feature CSS 會被打包到前面，造成 cascade layer 順序錯亂。
// 共用元件（ui/）自己的 CSS 也從 styles/index.css 匯入，不要在元件檔裡 import：
// 共用元件會被拆到比進入點更早執行的 chunk，它的 CSS 會跑到全域樣式前面（docs/design/ui-b-p7.md §2.3）。
import './styles/index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { preloadLazyPages } from './lib/lazyPage.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// 不常用的頁面改成進入時才載入；常用的幾頁等瀏覽器閒下來再在背景抓好
preloadLazyPages();
