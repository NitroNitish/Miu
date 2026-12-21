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
        isMonthsaryTheme ? 'text-[#C98C9B]' : 'text-[#8E8EA0]'
      }`}
    >
      <div
        className={`flex items-center gap-1 px-3 py-2 rounded-2xl rounded-tl-sm shadow-xs ${
          isMonthsaryTheme
            ? 'bg-[#2B0912]/90 border border-[#541625]'
            : 'bg-[#F0EFED] dark:bg-[#444654] border border-transparent dark:border-[#3E3F4B]'
        }`}
      >
        <span
          className={`w-1.5 h-1.5 rounded-full typing-dot-1 ${
            isMonthsaryTheme ? 'bg-[#E57391]' : 'bg-[#8E8EA0]'
          }`}
        />
        <span
          className={`w-1.5 h-1.5 rounded-full typing-dot-2 ${
            isMonthsaryTheme ? 'bg-[#E57391]' : 'bg-[#8E8EA0]'
          }`}
        />
        <span
          className={`w-1.5 h-1.5 rounded-full typing-dot-3 ${
            isMonthsaryTheme ? 'bg-[#E57391]' : 'bg-[#8E8EA0]'
          }`}
        />
      </div>
      <span className="text-[11px] italic">{partnerName} is typing...</span>
    </div>
  );
};
