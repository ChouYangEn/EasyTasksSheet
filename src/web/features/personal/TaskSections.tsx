import type { ReactNode } from 'react';
import { Badge, Skeleton } from '../../ui/index.ts';

/** 區塊卡片：標題列（標題 + 計數 + 小字說明 + 右側控制項）＋ 內容 */
export function SectionCard({
  id,
  title,
  count,
  note,
  controls,
  className = '',
  children,
}: {
  id: string;
  title: string;
  count: number | null;
  /** 標題旁的一行小字說明 */
  note?: ReactNode;
  controls?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`pl-card ${className}`} aria-labelledby={id}>
      <div className="pl-card-head">
        <h2 id={id} className="pl-card-title" tabIndex={-1}>
          {title}
        </h2>
        {count != null && (
          <Badge count className="pl-card-count">
            {count}
          </Badge>
        )}
        {note != null && <span className="pl-card-note">{note}</span>}
        {controls != null && <span className="pl-card-controls">{controls}</span>}
      </div>
      {children}
    </section>
  );
}

export function SkeletonRows({ n = 3 }: { n?: number }) {
  return (
    <div className="pl-skeleton" aria-busy="true" aria-label="載入中">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="pl-skeleton-row">
          <Skeleton width={56} height={20} />
          <Skeleton width={`${60 - (i % 4) * 12}%`} />
          <Skeleton width={48} />
        </div>
      ))}
    </div>
  );
}
