import { fetchDetails } from '../play-api.mjs';
import { route } from './_handler.js';
export default route('POST', body => fetchDetails(body));
