import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { App } from '../../src/App';

describe('App smoke test', () => {
  it('renders the GroveStudio AI shell heading', () => {
    render(createElement(App));
    expect(screen.getByRole('heading', { name: 'GroveStudio AI' })).toBeDefined();
    expect(screen.getByTestId('isolation-badge')).toBeDefined();
  });
});
