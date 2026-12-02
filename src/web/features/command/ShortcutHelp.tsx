import { Fragment, useMemo } from 'react';
import { useMe } from '../../lib/auth.ts';
import { NAV_ENTRIES } from '../../shell/nav.ts';
import { Dialog, Kbd } from '../../ui/index.ts';
import { keysText, parseKeys, shortcutSections } from './helpModel.ts';
import { modKeyLabel, navPages } from './model.ts';
import { closeHelp, useCommandState } from './store.ts';
import './command.css';

function Keys({ keys, mod }: { keys: string; mod: string }) {
  const combos = parseKeys(keys, mod);
  return (
    <span className="kbd-help-keys" role="img" aria-label={keysText(keys, mod)}>
      {combos.map((combo, ci) => (
        <Fragment key={ci}>
          {ci > 0 && <span className="kbd-help-sep">或</span>}
          {combo.steps.map((step, si) => (
            <Fragment key={si}>
              {si > 0 && <span className="kbd-help-sep">然後</span>}
              <span className="kbd-help-combo">
                {step.map((k, ki) => (
                  <Kbd key={ki}>{k}</Kbd>
                ))}
              </span>
            </Fragment>
          ))}
        </Fragment>
      ))}
    </span>
  );
}

/** 快捷鍵說明表（按 ? 開啟；docs/design/ui-b-p6.md） */
export function ShortcutHelp() {
  const { help: open } = useCommandState();
  const capList = useMe().data?.capabilities;
  const sections = useMemo(
    () => shortcutSections(navPages(NAV_ENTRIES, new Set<string>(capList ?? []))),
    [capList],
  );
  const mod = modKeyLabel();
  return (
    <Dialog open={open} onClose={closeHelp} title="快捷鍵說明" size="lg">
      {/* 開啟時焦點放在內容上（data-autofocus），方向鍵 / PageDown / End 就能直接捲動 */}
      <div className="kbd-help" tabIndex={-1} data-autofocus="" data-shortcut-help="">
        {sections.map((s) => (
          <section key={s.key} className="kbd-help-section" aria-labelledby={`kbd-help-${s.key}`}>
            <h3 id={`kbd-help-${s.key}`} className="kbd-help-title">
              {s.title}
            </h3>
            {s.note && <p className="kbd-help-note">{s.note}</p>}
            <dl className="kbd-help-rows">
              {s.rows.map((r) => (
                <div key={`${r.keys}-${r.desc}`} className="kbd-help-row">
                  <dt>
                    <Keys keys={r.keys} mod={mod} />
                  </dt>
                  <dd>{r.desc}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
