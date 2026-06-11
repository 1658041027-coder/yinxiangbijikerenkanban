/// <reference types="vite/client" />

import type { WorkbenchApi } from './lib/api';

declare global {
  interface Window {
    workbench?: WorkbenchApi;
  }
}

export {};
