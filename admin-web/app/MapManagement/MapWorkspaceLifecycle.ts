export function isMapWorkbenchActive(
  openedMapId: string | null,
  mobileMode: boolean,
  breadcrumb: string | null | undefined,
): boolean {
  return openedMapId !== null && (mobileMode || breadcrumb != null);
}
