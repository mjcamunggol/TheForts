function OptionToggleButton({ options, value, onChange, ariaLabel }) {
  const activeIndex = options.findIndex((option) => option.value === value);

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="relative grid min-h-[3.5rem] w-full grid-cols-2 items-stretch rounded-full bg-[#102E46] p-1 shadow-sm sm:w-[400px]"
    >
      <span
        aria-hidden="true"
        className={`absolute bottom-1 left-1 right-1/2 top-1 rounded-full bg-[#FAF7F2] shadow-sm transition-transform duration-300 ease-out motion-reduce:transition-none ${
          activeIndex === 1 ? 'translate-x-full' : ''
        }`}
      />
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={`relative z-10 flex min-w-0 items-center justify-center rounded-full px-2 py-2 text-center text-[11px] font-semibold leading-tight transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C2A06B] sm:px-3 sm:text-xs ${
              selected ? 'text-[#102E46]' : 'text-[#FAF7F2]'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export default OptionToggleButton;
