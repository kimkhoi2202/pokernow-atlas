/* tslint:disable */
/* eslint-disable */
export class Solver {
  free(): void;
  [Symbol.dispose](): void;
  gap(): number;
  constructor(json: string);
  grid(): string;
  step(iteration: number): void;
  /**
   * After a zero-reach finish: the steps to hold for a new solve, as JSON ("[]" when none).
   */
  locks(): string;
  finish(): string;
  memory(): number;
  allocate(): void;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
  readonly memory: WebAssembly.Memory;
  readonly __wbg_solver_free: (a: number, b: number) => void;
  readonly solver_allocate: (a: number) => void;
  readonly solver_finish: (a: number) => [number, number, number, number];
  readonly solver_gap: (a: number) => number;
  readonly solver_grid: (a: number) => [number, number, number, number];
  readonly solver_locks: (a: number) => [number, number];
  readonly solver_memory: (a: number) => number;
  readonly solver_new: (a: number, b: number) => [number, number, number];
  readonly solver_step: (a: number, b: number) => void;
  readonly __wbindgen_externrefs: WebAssembly.Table;
  readonly __wbindgen_malloc: (a: number, b: number) => number;
  readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
  readonly __externref_table_dealloc: (a: number) => void;
  readonly __wbindgen_free: (a: number, b: number, c: number) => void;
  readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;
/**
* Instantiates the given `module`, which can either be bytes or
* a precompiled `WebAssembly.Module`.
*
* @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
*
* @returns {InitOutput}
*/
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
* If `module_or_path` is {RequestInfo} or {URL}, makes a request and
* for everything else, calls `WebAssembly.instantiate` directly.
*
* @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
*
* @returns {Promise<InitOutput>}
*/
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
