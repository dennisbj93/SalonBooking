import '@lightbook/ui/base.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BookingFlow } from './BookingFlow';

// Dev: /frisor-linding. Production: tenant from hostname (salon.platform.dk or custom domain).
const slug = location.pathname.split('/').filter(Boolean)[0] ?? 'frisor-linding';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BookingFlow slug={slug} />
  </StrictMode>,
);
