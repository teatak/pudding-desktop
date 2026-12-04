import { DismissableLayerBranch } from "@radix-ui/react-dismissable-layer";

import { CircleCheckIcon, InfoIcon, OctagonXIcon, TriangleAlertIcon } from "@/components/icons";

import { Spinner } from "@/components/Spinner";
import { Toaster } from "@/components/ui/sonner";
import { useI18n } from "@/i18n";

export function AppToaster() {
  const { t } = useI18n();
  return (
    <DismissableLayerBranch asChild>
      <Toaster
        className="toaster group app-toaster pointer-events-auto"
        position="top-center"
        visibleToasts={2}
        offset={{ top: "calc(env(safe-area-inset-top, 0px) + 48px)" }}
        mobileOffset={{ top: "calc(env(safe-area-inset-top, 0px) + 16px)" }}
        closeButton
        icons={{
          success: <CircleCheckIcon className="size-4" />,
          info: <InfoIcon className="size-4" />,
          warning: <TriangleAlertIcon className="size-4" />,
          error: <OctagonXIcon className="size-4" />,
          loading: <Spinner className="size-4" />,
        }}
        toastOptions={{
          closeButtonAriaLabel: t("common.close"),
          classNames: {
            toast: "cn-toast",
            loader: "flex size-4 items-center justify-center",
            content: "min-w-0 flex-1",
            description: "min-w-0 max-w-full",
            closeButton: "app-toast-close",
          },
        }}
      />
    </DismissableLayerBranch>
  );
}
