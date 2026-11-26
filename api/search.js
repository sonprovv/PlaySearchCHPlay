import { searchKeyword } from '../play-api.mjs';
import { route } from './_handler.js';
export default route('POST', body => searchKeyword(body));
