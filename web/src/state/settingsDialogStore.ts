import { create } from "zustand";

import type { SettingsSectionID } from "@/lib/route";

type SettingsDialogState = {
  open: boolean;
  section: SettingsSectionID;
};

export const useSettingsDialogStore = create<SettingsDialogState>()(() => ({
  open: false,
  section: "dialogue",
}));

export function openSettings(section?: SettingsSectionID) {
  useSettingsDialogStore.setState((state) => ({
    open: true,
    section: section ?? (state.open ? state.section : "dialogue"),
  }));
}

export function setSettingsSection(section: SettingsSectionID) {
  useSettingsDialogStore.setState({ section });
}

export function closeSettings() {
  useSettingsDialogStore.setState({ open: false });
}
