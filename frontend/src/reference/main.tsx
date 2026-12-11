// The reference page's entry: ?theme=light|dark and ?layout=desktop|phone choose what it draws.
import { createRoot } from 'react-dom/client';
import { systemClock } from '../core/clock';
import type { Platform } from '../platform/types';
import { AppProvider } from '../ui/app/store';
import { Reference } from './Reference';
import '../ui/styles/index.css';
import './reference.css';

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get('theme') === 'dark' ? 'dark' : 'light';
const layout = params.get('layout') === 'phone' ? 'phone' : 'desktop';
// The layout and a clock are all its components read from the app, for a sheet opened on phone; it has no database.
const platform = { kind: 'web' } as Platform;
createRoot(document.getElementById('root')!).render(
  <AppProvider platform={platform} clock={systemClock} layout={layout}>
    <Reference layout={layout} />
  </AppProvider>,
);
