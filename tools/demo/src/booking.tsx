import { installInBrowserApi } from './shim';
import '@lightbook/ui/base.css';
import '../../../apps/sites/src/styles.css';
import { createRoot } from 'react-dom/client';
import { BookingFlow } from '../../../apps/sites/src/BookingFlow';

installInBrowserApi();
createRoot(document.getElementById('root')!).render(<BookingFlow slug="frisor-linding" />);
