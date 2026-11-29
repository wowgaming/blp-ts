// jpeg-js ships types only for its index, which also pulls in its Node-oriented encoder.
declare module 'jpeg-js/lib/decoder.js' {
  import type { decode } from 'jpeg-js';
  const decodeJpeg: typeof decode;
  export default decodeJpeg;
}
