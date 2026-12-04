export const copyButtonClass = 'cove-copy-button';
export const copyButtonCornerClass = 'cove-copy-button--corner';

/** Shared by the app document and the script-disabled rich-text iframe. */
export const copyButtonStyles = `
.${copyButtonClass} {
  display: inline-block;
  align-self: center;
  flex-shrink: 0;
  max-inline-size: 100%;
  overflow: hidden;
  border: 0;
  border-radius: 5px;
  background: #fff;
  box-shadow: inset 0 0 0 1px #18181b20;
  color: #18181b;
  padding: 2px 7px;
  font: 13px/1.25 ui-monospace, Menlo, Consolas, monospace;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}
.${copyButtonClass}:hover:not(:disabled) { background: #e4e4e7; }
.${copyButtonClass}:focus-visible { outline: 2px solid #5b93f5; outline-offset: 2px; }
.${copyButtonClass}:disabled { opacity: 0.55; cursor: default; }
.${copyButtonCornerClass} {
  position: absolute;
  inset-block-start: 4px;
  inset-inline-end: 4px;
  max-inline-size: calc(100% - 8px);
}
`;
