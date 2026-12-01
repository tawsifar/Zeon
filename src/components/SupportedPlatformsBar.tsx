'use client';

import React, { useState } from 'react';
import { useTheme } from '@/context/ThemeContext';

export function SupportedPlatformsBar() {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [showMore, setShowMore] = useState(false);

  const primaryPlatforms = [
    {
      name: 'YouTube',
      color: '#FF0000',
      icon: (
        <svg className="w-4 h-4 fill-[#FF0000]" viewBox="0 0 24 24">
          <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
        </svg>
      ),
    },
    {
      name: 'TikTok',
      color: isDark ? '#FFFFFF' : '#000000',
      icon: (
        <svg className="w-4 h-4" viewBox="0 0 24 24">
          <path
            fill={isDark ? '#FFFFFF' : '#000000'}
            d="M19.589 6.686a4.793 4.793 0 0 1-3.77-4.245V2h-3.445v13.672a2.896 2.896 0 0 1-5.201 1.743l-.068-.102a2.895 2.895 0 0 1 2.373-4.537c.394 0 .769.078 1.114.22V9.45a6.34 6.34 0 0 0-1.114-.1c-3.535 0-6.4 2.865-6.4 6.4s2.865 6.4 6.4 6.4a6.402 6.402 0 0 0 6.399-6.4V8.472a8.17 8.17 0 0 0 4.712 1.488V6.515a4.838 4.838 0 0 1-1.001.171z"
          />
        </svg>
      ),
    },
    {
      name: 'Instagram',
      color: '#E1306C',
      icon: (
        <svg className="w-4 h-4 fill-[#E1306C]" viewBox="0 0 24 24">
          <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
        </svg>
      ),
    },
    {
      name: 'Facebook',
      color: '#1877F2',
      icon: (
        <svg className="w-4 h-4 fill-[#1877F2]" viewBox="0 0 24 24">
          <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
        </svg>
      ),
    },
    {
      name: 'Vimeo',
      color: '#1AB7EA',
      icon: (
        <svg className="w-4 h-4 fill-[#1AB7EA]" viewBox="0 0 24 24">
          <path d="M23.977 6.416c-.105 2.338-1.739 5.543-4.894 9.609-3.268 4.247-6.026 6.37-8.29 6.37-1.409 0-2.578-1.294-3.553-3.881L5.322 11.4C4.603 8.816 3.834 7.525 3.01 7.525c-.179 0-.806.378-1.881 1.132L0 7.197c1.185-1.044 2.351-2.084 3.501-3.128C5.127 2.73 6.34 2.184 7.14 2.184c1.934 0 3.109 1.309 3.525 3.927.447 2.828.756 4.582.935 5.263.535 2.454 1.114 3.682 1.745 3.682.473 0 1.18-.755 2.122-2.264.939-1.51 1.442-2.664 1.503-3.465.109-1.393-.388-2.09-1.492-2.09-.509 0-1.05.114-1.62.344 1.05-3.435 3.056-5.114 6.02-5.034 2.213.061 3.256 1.464 3.129 4.208z" />
        </svg>
      ),
    },
    {
      name: 'Reddit',
      color: '#FF4500',
      icon: (
        <svg className="w-4 h-4 fill-[#FF4500]" viewBox="0 0 24 24">
          <path d="M12 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0zm5.01 4.744c.688 0 1.25.561 1.25 1.249a1.25 1.25 0 0 1-2.498.056l-2.597-.547-.8 3.747c1.824.07 3.48.632 4.674 1.488.308-.309.73-.491 1.207-.491.968 0 1.754.786 1.754 1.754 0 .716-.435 1.333-1.01 1.614a3.111 3.111 0 0 1 .042.52c0 2.694-3.13 4.87-7.004 4.87-3.874 0-7.004-2.176-7.004-4.87 0-.183.015-.366.043-.534A1.748 1.748 0 0 1 4.028 12c0-.968.786-1.754 1.754-1.754.463 0 .898.196 1.207.49 1.207-.883 2.878-1.43 4.744-1.487l.885-4.182a.342.342 0 0 1 .14-.197.35.35 0 0 1 .238-.042l2.906.617a1.214 1.214 0 0 1 1.108-.701zM9.25 12C8.56 12 8 12.56 8 13.25c0 .69.56 1.25 1.25 1.25.69 0 1.25-.56 1.25-1.25C10.5 12.56 9.94 12 9.25 12zm5.5 0c-.69 0-1.25.56-1.25 1.25 0 .69.56 1.25 1.25 1.25.69 0 1.25-.56 1.25-1.25 0-.69-.56-1.25-1.25-1.25zm-5.465 4.544a.438.438 0 0 0-.044.618c.688.826 2.054 1.189 2.76 1.189.704 0 2.07-.363 2.758-1.189a.438.438 0 0 0-.68-.553c-.438.525-1.391.826-2.078.826-.688 0-1.642-.301-2.08-.826a.439.439 0 0 0-.636-.065z" />
        </svg>
      ),
    },
    {
      name: 'X',
      color: isDark ? '#FFFFFF' : '#000000',
      icon: (
        <svg className="w-4 h-4" viewBox="0 0 24 24">
          <path
            fill={isDark ? '#FFFFFF' : '#000000'}
            d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
          />
        </svg>
      ),
    },
    {
      name: 'SoundCloud',
      color: '#FF5500',
      icon: (
        <svg className="w-4 h-4 fill-[#FF5500]" viewBox="0 0 24 24">
          <path d="M1.175 12.225c-.051 0-.094.045-.101.1l-.314 3.737.314 3.652c.007.057.05.098.101.098.053 0 .096-.041.103-.098l.348-3.652-.348-3.737c-.007-.055-.05-.1-.103-.1zm1.25 0c-.053 0-.096.045-.103.1l-.314 3.737.314 3.652c.007.057.05.098.103.098.051 0 .094-.041.101-.098l.348-3.652-.348-3.737c-.007-.055-.05-.1-.101-.1zm1.25-.327c-.058 0-.106.048-.113.109l-.304 4.064.304 3.543c.007.061.055.109.113.109.055 0 .103-.048.11-.109l.34-3.543-.34-4.064c-.007-.061-.055-.109-.11-.109zm1.25-.654c-.063 0-.115.053-.12.12l-.297 4.718.297 3.435c.005.067.057.12.12.12.06 0 .112-.053.117-.12l.333-3.435-.333-4.718c-.005-.067-.057-.12-.117-.12zm1.25-.327c-.068 0-.125.058-.13.13l-.287 5.045.287 3.326c.005.072.062.13.13.13.066 0 .123-.058.128-.13l.325-3.326-.325-5.045c-.005-.072-.062-.13-.128-.13zm1.25-.327c-.073 0-.133.063-.138.141l-.279 5.372.279 3.217c.005.078.065.141.138.141.071 0 .131-.063.136-.141l.317-3.217-.317-5.372c-.005-.078-.065-.141-.136-.141zm1.25-.327c-.079 0-.144.068-.149.153l-.269 5.699.269 3.108c.005.085.07.153.149.153.076 0 .141-.068.146-.153l.309-3.108-.309-5.699c-.005-.085-.07-.153-.146-.153zm11.75 3.326c-.727 0-1.394.271-1.908.718-.383-2.617-2.611-4.634-5.342-4.634-.486 0-.952.064-1.397.184l-.103 8.358h8.75c1.657 0 3-1.343 3-3s-1.343-3-3-3z" />
        </svg>
      ),
    },
    {
      name: 'Pinterest',
      color: '#BD081C',
      icon: (
        <svg className="w-4 h-4 fill-[#BD081C]" viewBox="0 0 24 24">
          <path d="M12 0a12 12 0 0 0-4.37 23.18c-.06-.94-.12-2.39.02-3.42l1.04-4.41s-.27-.53-.27-1.31c0-1.23.71-2.15 1.6-2.15.75 0 1.12.56 1.12 1.24 0 .76-.48 1.89-.73 2.94-.21.88.44 1.6 1.31 1.6 1.57 0 2.78-1.65 2.78-4.04 0-2.11-1.52-3.59-3.68-3.59-2.51 0-3.98 1.88-3.98 3.82 0 .76.29 1.57.66 2.01.07.09.08.17.06.26l-.25 1.02c-.04.16-.13.2-.3.12-1.12-.52-1.82-2.15-1.82-3.46 0-2.82 2.05-5.41 5.91-5.41 3.1 0 5.51 2.21 5.51 5.16 0 3.08-1.94 5.56-4.64 5.56-.91 0-1.76-.47-2.05-1.03l-.56 2.13c-.2.78-.75 1.76-1.12 2.36A12 12 0 1 0 12 0z" />
        </svg>
      ),
    },
  ];

  const additionalPlatforms = [
    'LinkedIn',
    'TeraBox',
    'Twitch',
    'Bilibili',
    'Dailymotion',
    'Kick',
    'Bandcamp',
    'Threads',
  ];

  return (
    <div className="w-full max-w-4xl mx-auto space-y-3 pt-2 select-none">
      {/* Title with flanking lines in Dark mode */}
      <div className="flex items-center justify-center gap-4">
        {isDark && (
          <div className="hidden sm:block h-[1px] w-28 bg-gradient-to-r from-transparent to-white/15" />
        )}
        <span
          className={`text-xs font-semibold tracking-wide ${
            isDark ? 'text-slate-400' : 'text-slate-500'
          }`}
        >
          Works with your favorite platforms
        </span>
        {isDark && (
          <div className="hidden sm:block h-[1px] w-28 bg-gradient-to-l from-transparent to-white/15" />
        )}
      </div>

      {/* Frosted Badge Strip */}
      <div className="flex justify-center">
        <div
          className={`relative inline-flex flex-wrap items-center justify-center gap-x-4 gap-y-2 sm:gap-6 px-5 sm:px-6 py-2.5 rounded-3xl sm:rounded-full border backdrop-blur-xl transition-all ${
            isDark
              ? 'bg-white/[0.03] border-white/[0.08] shadow-[0_8px_24px_rgba(0,0,0,0.3)]'
              : 'bg-white/70 border-white/90 shadow-[0_6px_20px_rgba(124,92,255,0.08)]'
          }`}
        >
          {primaryPlatforms.map((p) => (
            <div
              key={p.name}
              className="flex items-center gap-1.5 cursor-default hover:scale-105 transition-transform"
            >
              {p.icon}
              <span
                className={`text-xs font-medium tracking-tight ${
                  isDark ? 'text-slate-300' : 'text-slate-700'
                }`}
              >
                {p.name}
              </span>
            </div>
          ))}

          {/* + More Button with Popover Tooltip */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowMore(!showMore)}
              onMouseEnter={() => setShowMore(true)}
              className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border transition-all cursor-pointer ${
                isDark
                  ? 'bg-white/[0.06] border-white/15 text-indigo-300 hover:text-white'
                  : 'bg-indigo-50 border-indigo-200 text-indigo-600 hover:bg-indigo-100'
              }`}
            >
              + More
            </button>

            {showMore && (
              <div
                onMouseLeave={() => setShowMore(false)}
                className={`absolute bottom-full left-1/2 -translate-x-1/2 mb-2 p-3 rounded-2xl border backdrop-blur-2xl shadow-2xl z-30 w-64 text-center space-y-2 ${
                  isDark
                    ? 'bg-[#0f1226]/95 border-white/15 text-slate-200'
                    : 'bg-white/95 border-indigo-100 text-slate-800'
                }`}
              >
                <span className="text-[10px] uppercase font-bold tracking-wider text-indigo-400 block">
                  Also Supported:
                </span>
                <div className="flex flex-wrap gap-1.5 justify-center">
                  {additionalPlatforms.map((plat) => (
                    <span
                      key={plat}
                      className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                        isDark
                          ? 'bg-white/[0.08] text-slate-300'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {plat}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
