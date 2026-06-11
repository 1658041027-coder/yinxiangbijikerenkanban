declare module 'foliate-js/view.js' {
  export function makeBook(file: File | Blob | string): Promise<{
    metadata?: {
      title?: string | Record<string, string>;
      author?: Array<{ name?: string | Record<string, string> }>;
      creator?: Array<{ name?: string | Record<string, string> }>;
    };
    sections?: Array<{
      id?: string;
      linear?: string;
      load?: () => Promise<string>;
      unload?: () => void;
      createDocument?: () => Promise<Document>;
    }>;
    toc?: Array<{
      label?: string;
      href?: string;
      subitems?: unknown[];
      children?: unknown[];
    }>;
    destroy?: () => void;
  }>;
}

declare module 'foliate-js/mobi.js' {
  export class MOBI {
    constructor(options?: { unzlib?: (data: Uint8Array) => Uint8Array });
    open(blob: Blob): Promise<unknown>;
  }
  export function isMOBI(blob: Blob): Promise<boolean>;
}

declare module 'foliate-js/vendor/fflate.js' {
  export function unzlibSync(data: Uint8Array): Uint8Array;
}
