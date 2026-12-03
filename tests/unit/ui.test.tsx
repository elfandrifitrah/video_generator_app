import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/App';
import { useWorkspaceStore } from '../../src/store';

describe('GroveStudio AI — 7-Screen Studio UI (M5)', () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      activeScreen: 'dashboard',
      theme: 'light',
      folderReconnectRequired: false,
      unsupportedBrowserWarning: null,
    });
  });

  it('renders and navigates across all 7 screens with zero publish/upload buttons anywhere', async () => {
    render(<App />);

    const screenIds = [
      'dashboard',
      'new-video',
      'production-run',
      'assets',
      'preview',
      'settings',
      'logs',
    ];

    for (const id of screenIds) {
      const navBtn = screen.getByTestId(`nav-${id}`);
      fireEvent.click(navBtn);
      expect(navBtn).toHaveAttribute('aria-current', 'page');
      expect(await screen.findByTestId(`screen-${id}`)).toBeInTheDocument();

      // Verify zero publish or upload-to-platform buttons exist on any screen
      const buttons = screen.getAllByRole('button');
      for (const btn of buttons) {
        expect(btn.textContent ?? '').not.toMatch(
          /\b(publish|upload to youtube|upload to tiktok)\b/i,
        );
      }
    }
  });

  it('toggles between warm storybook light theme and dark studio theme', () => {
    render(<App />);
    const toggle = screen.getByTestId('theme-toggle-btn');
    expect(toggle.textContent).toContain('Dark Studio');
    fireEvent.click(toggle);
    expect(toggle.textContent).toContain('Light Theme');
    expect(useWorkspaceStore.getState().theme).toBe('dark');
  });

  it('masks all API key inputs in SettingsScreen as type=password', async () => {
    render(<App />);
    fireEvent.click(screen.getByTestId('nav-settings'));

    const geminiInput = await screen.findByLabelText(/Google Gemini API Key/i);
    const elevenInput = screen.getByLabelText(/ElevenLabs API Key/i);
    const klingAk = screen.getByLabelText(/Kling Access Key/i);
    const klingSk = screen.getByLabelText(/Kling Secret Key/i);

    expect(geminiInput).toHaveAttribute('type', 'password');
    expect(elevenInput).toHaveAttribute('type', 'password');
    expect(klingAk).toHaveAttribute('type', 'password');
    expect(klingSk).toHaveAttribute('type', 'password');
  });

  it('renders live itemized cost estimate on New Video screen', async () => {
    render(<App />);
    fireEvent.click(screen.getByTestId('nav-new-video'));
    expect(await screen.findByTestId('live-cost-estimate')).toBeInTheDocument();
  });
});
