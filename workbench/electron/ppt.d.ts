declare module 'ppt' {
  interface PptModule {
    version: string;
    parse_pptcfb(cfb: unknown): unknown;
    readFile(path: string, opts?: unknown): unknown;
    utils: { to_text(pres: unknown): string };
  }
  const ppt: PptModule;
  export default ppt;
}