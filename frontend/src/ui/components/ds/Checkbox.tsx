// A tick that chooses something: a row in Select, an option, a setting. It never marks work done, which the check circle
// does (CheckCircle). Everything a plain checkbox takes, it takes.

import type { ComponentPropsWithRef } from 'react';

export function Checkbox({ className, ...props }: Omit<ComponentPropsWithRef<'input'>, 'type'>) {
  return <input {...props} type="checkbox" className={className ? `checkbox ${className}` : 'checkbox'} />;
}
