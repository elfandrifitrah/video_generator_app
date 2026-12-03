import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ComposeScreen } from '../../src/ui/screens/ComposeScreen';

describe('M8 Compose Studio UI (No-AI Local Mode)', () => {
  it('renders 100% Local Compose Mode, adds/edits scenes, switches 16:9/9:16, and has zero publish buttons', () => {
    render(<ComposeScreen />);

    expect(screen.getByTestId('screen-compose')).toBeInTheDocument();
    expect(screen.getByText(/100% Local Compose Mode/i)).toBeInTheDocument();
    expect(screen.getByText(/Scenes \(2\)/i)).toBeInTheDocument();

    // Add a 3rd scene
    fireEvent.click(screen.getByTestId('compose-add-scene-btn'));
    expect(screen.getByText(/Scenes \(3\)/i)).toBeInTheDocument();

    // Edit narration
    const narration = screen.getByLabelText(/Scene Narration/i);
    fireEvent.change(narration, { target: { value: 'Updated local narration line.' } });
    expect(narration).toHaveValue('Updated local narration line.');

    // Switch 16:9 -> 9:16
    const aspectSelect = screen.getByTestId('compose-aspect-select');
    fireEvent.change(aspectSelect, { target: { value: '9:16' } });
    expect(aspectSelect).toHaveValue('9:16');

    // Zero publish/upload buttons
    for (const btn of screen.getAllByRole('button')) {
      expect(btn.textContent ?? '').not.toMatch(
        /\b(publish|upload to youtube|upload to tiktok)\b/i,
      );
    }
  });
});
