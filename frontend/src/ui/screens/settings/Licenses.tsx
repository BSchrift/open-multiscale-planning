// Settings > Open source licenses: other people's code in the apps and the server, each package with its license's text
// under it, from the licenses.json its build made (scripts/licenses.ts).

import { useEffect, useId, useRef, useState } from 'react';
import type { Licenses } from '../../../../scripts/licenses';
import type { Layout } from '../../app/registry';
import { Button, Fold, Icon } from '../../components/ds';

async function loadLicenses(): Promise<Licenses | 'failed'> {
  try {
    const response = await fetch('/licenses.json');
    return response.ok ? ((await response.json()) as Licenses) : 'failed';
  } catch {
    return 'failed';
  }
}

export function LicensesPage(props: { layout: Layout }) {
  const [licenses, setLicenses] = useState<Licenses | 'failed' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const id = useId();
  // Opened from a button on the page underneath, which is hidden now, so focus starts at this page's heading.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    void loadLicenses().then(setLicenses);
  }, []);
  const tryAgain = () => {
    // The button goes as the list loads.
    heading.current?.focus({ preventScroll: true });
    setLicenses(null);
    void loadLicenses().then(setLicenses);
  };
  return (
    <div className={props.layout === 'phone' ? 'stack settings' : 'wrap stack32 settings'}>
      <h1 ref={heading} tabIndex={-1}>
        Open source licenses
      </h1>
      {licenses === 'failed' && (
        <div role="alert" className="stack8">
          <p>Couldn't load the licenses</p>
          <div>
            <Button type="button" onClick={tryAgain}>
              Try again
            </Button>
          </div>
        </div>
      )}
      {licenses &&
        licenses !== 'failed' &&
        licenses.groups.map((group, g) => (
          <section key={group.name} className="stack8" aria-labelledby={`${id}g${g}`}>
            <h2 id={`${id}g${g}`}>{group.name}</h2>
            <div className="card licenses">
              {group.packages.map((pkg, p) => {
                const text = `${id}g${g}p${p}`;
                const shown = open === pkg.name;
                return (
                  <div key={pkg.name} className="licenseitem">
                    <button className="licenserow" type="button" aria-expanded={shown} aria-controls={text} onClick={() => setOpen(shown ? null : pkg.name)}>
                      <span className="lrowmain">
                        <span className="lrowtitle">{pkg.name}</span>
                        <span className="lrowmeta">{pkg.version ? `${pkg.license}, version ${pkg.version}` : pkg.license}</span>
                      </span>
                      <Icon name={shown ? 'chevron-down' : 'chevron-right'} size={16} />
                    </button>
                    <Fold open={shown} id={text} className="licensetext">
                      {licenses.texts[pkg.text]}
                    </Fold>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
    </div>
  );
}
