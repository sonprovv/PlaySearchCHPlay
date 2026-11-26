import { config } from '../play-api.mjs';
import { route } from './_handler.js';
export default route('GET', () => config('cloud'), { auth: false });
