import React from 'react';
import { Text } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';
import uiReducer, { setDatePreset, showToast } from '../src/store/uiSlice';

test('renders LoginScreen after session bootstrap completes', async () => {
  let tree: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  });

  const texts = tree!.root
    .findAllByType(Text)
    .map((node) => node.props.children)
    .flat()
    .join(' ');

  expect(texts).toContain('CABLE TV OPS');
  expect(texts).toContain('Sign In');

  await ReactTestRenderer.act(async () => {
    tree!.unmount();
  });
});

test('Redux UI reducer updates date range preset and toast state', () => {
  let state = uiReducer(undefined, setDatePreset('TODAY'));
  expect(state.dateRange.preset).toBe('TODAY');
  expect(state.dateRange.startDate).toBe(state.dateRange.endDate);

  state = uiReducer(state, showToast({ message: 'Saved', type: 'success' }));
  expect(state.toast?.message).toBe('Saved');
  expect(state.toast?.type).toBe('success');
});
