import { createGateway } from '@lightbook/edge';

// Static sites app + /api and /public forwarded to the api Worker (service binding API).
export default createGateway('Onlinebooking');
