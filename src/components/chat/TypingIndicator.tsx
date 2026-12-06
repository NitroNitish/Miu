import React from 'react';

interface TypingIndicatorProps {
  partnerName?: string;
  isMonthsaryTheme?: boolean;
}

export const TypingIndicator: React.FC<TypingIndicatorProps> = ({
  partnerName = 'Elena',
  isMonthsaryTheme = false,
}) => {
  return (
    <div
      className={`flex items-center gap-2 px-3 py-2 text-xs animate-fade-in ${
        isMonthsaryTheme ? 'text-[#8C4B61]' : 'text-[#777777] dark:text-[#999999]'
      }`}
    >
      <div
        className={`flex items-center gap-1 px-3 py-2 rounded-2xl rounded-tl-sm shadow-xs ${
          isMonthsaryTheme
            ? 'bg-[#F9E3E9] border border-[#EDC7D3]'
            : 'bg-[#F0EFED] dark:bg-[#26272B]'
        }`}
      >
        <span
          className={`w-1.5 h-1.5 rounded-full typing-dot-1 ${
            isMonthsaryTheme ? 'bg-[#8E2B4D]' : 'bg-neutral-400 dark:bg-neutral-500'
          }`}
        />
        <span
          className={`w-1.5 h-1.5 rounded-full typing-dot-2 ${
            isMonthsaryTheme ? 'bg-[#8E2B4D]' : 'bg-neutral-400 dark:bg-neutral-500'
          }`}
        />
        <span
          className={`w-1.5 h-1.5 rounded-full typing-dot-3 ${
            isMonthsaryTheme ? 'bg-[#8E2B4D]' : 'bg-neutral-400 dark:bg-neutral-500'
          }`}
        />
      </div>
      <span className="text-[11px] italic">{partnerName} is typing...</span>
    </div>
  );
};
