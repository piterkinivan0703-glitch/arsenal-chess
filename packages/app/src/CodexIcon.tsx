/** Иконка книги/свитка для кнопок открытия Кодекса (не тянет сам экран в основной чанк). */
export default function BookIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5Z" />
      <path d="M4 4.5v17M20 15H6.5A2.5 2.5 0 0 0 4 17.5M8 6h8M8 10h6" />
    </svg>
  );
}
