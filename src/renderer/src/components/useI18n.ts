import { useCallback, useContext } from "react";
import { useTranslation } from "react-i18next";
import type { AppLocale } from "../../../shared/i18n";
import { I18nContext } from "./I18nContext";

export function useI18n(): {
  locale: AppLocale;
  setLocale: (locale: AppLocale) => void;
  t: (key: string, options?: Record<string, unknown>) => string;
} {
  const value = useContext(I18nContext);
  const { t } = useTranslation();
  const translate = useCallback(
    (key: string, options?: Record<string, unknown>): string =>
      t(key, options as never) as unknown as string,
    [t],
  );

  if (!value) {
    throw new Error("useI18n must be used within I18nProvider");
  }

  return {
    ...value,
    t: translate,
  };
}
