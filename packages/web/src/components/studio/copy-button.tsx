import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';
import { copyButtonClass, copyButtonCornerClass } from './copy-button-styles';

export function CopyButton({
  children, className, corner = false, announce = true, ...props
}: Omit<ComponentProps<'button'>, 'type'> & { corner?: boolean; announce?: boolean }) {
  return (
    <button {...props} type="button" className={cn(copyButtonClass, corner && copyButtonCornerClass, className)}>
      <span aria-live={announce ? 'polite' : undefined}>{children}</span>
    </button>
  );
}
