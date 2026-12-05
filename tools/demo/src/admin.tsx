import { installInBrowserApi } from './shim';
import '@lightbook/ui/base.css';
import '../../../apps/admin/src/styles.css';
import { createRoot } from 'react-dom/client';
import { App } from '../../../apps/admin/src/App';

installInBrowserApi();
createRoot(document.getElementById('root')!).render(<App />);
