import { BrowserPermissionSettings } from "@/components/settings/BrowserPermissionSettings";
import { BrowserSiteDataSettings } from "@/components/settings/BrowserSiteDataSettings";
import { BrowserAuthenticationSettings } from "@/components/settings/BrowserAuthenticationSettings";
import { PasswordSettings } from "@/components/settings/PasswordSettings";
import { SETTINGS_CONTENT_CLASS, SETTINGS_SECTION_HEADING_CLASS, SettingsSection } from "@/components/settings/shared";
import { ChevronRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useI18n } from "@/i18n";

// Same structure as the other settings pages: the heading sits in the
// centered content column with the section it names.
export function BrowserSettings() {
  const { t } = useI18n();
  return (
    <div className={SETTINGS_CONTENT_CLASS}>
      <SettingsSection title={t("browser.passwords")}>
        <PasswordSettings />
      </SettingsSection>
      <BrowserSiteDataSettings />
      <SettingsSection title={t("browser.permissionsTitle")}><BrowserPermissionSettings /></SettingsSection>
      <Collapsible className="border-t pt-3">
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" className="group -ml-2 gap-1.5 px-2">
            <ChevronRight className="size-4 group-data-[state=open]:rotate-90" />
            <span className={SETTINGS_SECTION_HEADING_CLASS}>{t("settings.section.advanced")}</span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-3">
          <SettingsSection title={t("browser.authResetTitle")}><BrowserAuthenticationSettings /></SettingsSection>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
