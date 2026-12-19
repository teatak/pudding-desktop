// The daemon supplies use-case groups. Gender comes from the Live voice catalog:
// https://firebase.google.com/docs/ai-logic/live-api/configuration
export const voiceGender: Readonly<Record<string, "male" | "female" | undefined>> = {
  Achird: "male", Algenib: "male", Algieba: "male", Alnilam: "male", Arlo: "male", Bodi: "male",
  Brio: "male", Charon: "male", Cruz: "male", Daro: "male", Elio: "male", Enceladus: "male",
  Enzo: "male", Fenrir: "male", Finn: "male", Gero: "male", Iapetus: "male", Jett: "male",
  Knox: "male", Koda: "male", Ludo: "male", Mako: "male", Milo: "male", Neno: "male",
  Olin: "male", Orus: "male", Puck: "male", Rami: "male", Rasalgethi: "male", Riko: "male",
  Sadachbia: "male", Sadaltager: "male", Schedar: "male", Umbriel: "male", Varo: "male", Zeno: "male",
  Zubenelgenubi: "male",
  Achernar: "female", Aoede: "female", Autonoe: "female", Callirrhoe: "female", Cleo: "female", Despina: "female",
  Enya: "female", Erinome: "female", Fola: "female", Gacrux: "female", Hali: "female", Jori: "female",
  Kira: "female", Kore: "female", Laomedeia: "female", Leda: "female", Lora: "female", Lumi: "female",
  Nika: "female", Nyla: "female", Pulcherrima: "female", Rina: "female", Sami: "female", Sola: "female",
  Sulafat: "female", Tari: "female", Tavi: "female", Tova: "female", Veda: "female", Vindemiatrix: "female",
  Zali: "female", Zephyr: "female", Zuri: "female",
};
