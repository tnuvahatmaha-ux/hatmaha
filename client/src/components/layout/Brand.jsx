/** סמל המטמיעון: לוח שיבוץ קטן, עם משבצת אחת שמחכה לשיבוץ */
export function BrandMark() {
  return (
    <div className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 20 20" fill="currentColor">
        <rect x="11" y="1" width="8" height="8" rx="2.2" />
        <rect x="1" y="1" width="8" height="8" rx="2.2" opacity=".4" />
        <rect x="11" y="11" width="8" height="8" rx="2.2" opacity=".4" />
        <rect x="1" y="11" width="8" height="8" rx="2.2" fill="#e08a24" />
      </svg>
    </div>
  );
}

export const APP_NAME = 'המטמיעון';

export function Brand() {
  return (
    <div className="brand">
      <BrandMark />
      <div className="brand-title">{APP_NAME}</div>
    </div>
  );
}
