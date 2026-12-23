import { expect, test } from 'vitest';
import { trainer } from '../core/templates.ts';
import { DesignStore } from './designStore.ts';

const named = (name: string) => ({ ...trainer, name });

test('a whole drag is one step back', () => {
  const store = new DesignStore(named('a'));
  for (const name of ['b', 'c', 'd']) store.preview(named(name));
  expect(store.canUndo).toBe(false);
  store.commit();
  expect(store.design.name).toBe('d');
  store.undo();
  expect(store.design.name).toBe('a');
  expect(store.canUndo).toBe(false);
  store.redo();
  expect(store.design.name).toBe('d');
  expect(store.canRedo).toBe(false);
});

test('a new edit forgets what was undone', () => {
  const store = new DesignStore(named('a'));
  store.commit(named('b'));
  store.undo();
  store.commit(named('c'));
  expect(store.canRedo).toBe(false);
  store.undo();
  expect(store.design.name).toBe('a');
});

test('committing the same design makes no step', () => {
  const store = new DesignStore(trainer);
  store.commit();
  store.commit(trainer);
  expect(store.canUndo).toBe(false);
});

test('undo throws away an unfinished drag together with the last step', () => {
  const store = new DesignStore(named('a'));
  store.commit(named('b'));
  store.preview(named('half way'));
  store.undo();
  expect(store.design.name).toBe('a');
  store.redo();
  expect(store.design.name).toBe('b');
});

test('listeners hear every change', () => {
  const store = new DesignStore(named('a'));
  const heard: string[] = [];
  store.subscribe(({ name }) => heard.push(name));
  store.preview(named('b'));
  store.commit();
  store.undo();
  store.undo();
  expect(heard).toEqual(['a', 'b', 'b', 'a']);
});
