import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Photo } from '@/types';
import { useAudioTags } from '@/hooks/useAudioTags';

function Probe({ photo }: { photo?: Photo }): React.ReactElement {
  const { status } = useAudioTags(photo, Boolean(photo));
  return React.createElement('span', null, status);
}

describe('useAudioTags', () => {
  it('详情面板无选中项时不会因为缺少照片而抛错', () => {
    // DetailsPane 在 selectedPhotos 为空时仍需跑完所有 hook，随后才走空态早退。
    expect(renderToStaticMarkup(React.createElement(Probe))).toBe('<span>error</span>');
  });
});
