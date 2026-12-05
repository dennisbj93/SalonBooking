import '@lightbooking/ui/base.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BookingFlow } from './BookingFlow';

// Dev: /salon-nord. Production: tenant from hostname (salon.platform.dk or custom domain).
const slug = location.pathname.split('/').filter(Boolean)[0] ?? 'salon-nord';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BookingFlow slug={slug} />
  </StrictMode>,
);
