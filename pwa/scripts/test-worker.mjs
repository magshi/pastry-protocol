import {bundle} from './bundle.mjs';
// Exercise the exact Worker module we publish, without a private manifest.
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(bundle()).toString('base64'));
export default worker;
