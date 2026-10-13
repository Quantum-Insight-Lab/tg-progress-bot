import { describe, expect, it } from 'vitest';
import { inSettingsPlace } from '../src/domain/projects/create-project.ts';
import { canvasSettingsDecision } from '../src/telegram/canvas-settings.ts';

describe('настройки с канваса', () => {
  it('R-1125 чужое нажатие молчит, корень открывает меню', () => {
    expect(canvasSettingsDecision(false)).toBe('silent');
    expect(canvasSettingsDecision(true)).toBe('menu');
  });

  it('R-1123 ход настроек — личка или топик супергруппы, не обычная группа', () => {
    expect(inSettingsPlace('private')).toBe(true);
    expect(inSettingsPlace('supergroup')).toBe(true);
    expect(inSettingsPlace('group')).toBe(false);
  });
});
