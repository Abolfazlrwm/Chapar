// Copyright (c) 2026 Abolfazlrwm
// Minimal observable store with a Preact hook.
import { useEffect, useState } from "preact/hooks";

export class Store<T extends object> {
  private listeners = new Set<() => void>();
  constructor(private value: T) {}

  get(): T {
    return this.value;
  }

  set(update: Partial<T> | ((state: T) => Partial<T>)) {
    const patch = typeof update === "function" ? update(this.value) : update;
    this.value = { ...this.value, ...patch };
    for (const listener of this.listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/**
 * Subscribes the component to the store and returns `select(state)`.
 * The selector is evaluated on every render, so it may close over props.
 */
export function useStore<T extends object, S>(store: Store<T>, select: (state: T) => S): S {
  const [, force] = useState(0);
  useEffect(() => store.subscribe(() => force((n) => n + 1)), [store]);
  return select(store.get());
}
