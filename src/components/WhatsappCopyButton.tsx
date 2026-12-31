import React from 'react';
import { Check, MessageSquareText } from 'lucide-react';

interface WhatsappCopyButtonProps {
  onCopy: () => void;
  variant?: 'icon' | 'button';
  label?: string;
}

export function WhatsappCopyButton({
  onCopy,
  variant = 'icon',
  label = 'Copy WhatsApp Message',
}: WhatsappCopyButtonProps) {
  const [copied, setCopied] = React.useState(false);

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onCopy();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  if (variant === 'button') {
    return (
      <button
        type="button"
        onClick={handleClick}
        aria-label={copied ? 'Copied for passenger' : label}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1 ${
          copied
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
            : 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
        }`}
      >
        {copied ? (
          <>
            <Check className="w-3.5 h-3.5 text-emerald-600" />
            Copied for passenger!
          </>
        ) : (
          <>
            <MessageSquareText className="w-3.5 h-3.5" />
            {label}
          </>
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      title={copied ? 'Copied for passenger!' : label}
      aria-label={copied ? 'Copied for passenger' : label}
      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1 ${
        copied
          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 hover:text-slate-900 hover:border-slate-300'
      }`}
    >
      {copied ? (
        <>
          <Check className="w-3.5 h-3.5 text-emerald-600" />
          Copied
        </>
      ) : (
        <>
          <MessageSquareText className="w-3.5 h-3.5 text-emerald-600" />
          Copy
        </>
      )}
    </button>
  );
}
