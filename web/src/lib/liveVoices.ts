// The daemon groups Gemini by use case and GPT-Live by native language.
// https://firebase.google.com/docs/ai-logic/live-api/configuration
// https://developers.openai.com/api/docs/guides/live-conversations#voice-options
export const voiceGender: Readonly<Record<string, "male" | "female" | undefined>> = {
  marin: "female", cedar: "male", yomna: "female", nader: "male", pearl: "female",
  quartz: "female", ripple: "male", halo: "female", vesper: "male", aabha: "female",
  willow: "female", stone: "male", gleam: "female", meridian: "male", bossa: "female",
  tempo: "male", beacon: "male", delta: "female", cinder: "male", calandria: "female",
  compas: "male", hornero: "male", luciernaga: "female", destello: "male", senda: "female",
  lino: "male", nuri: "female", juni: "female", flitz: "male", brise: "female",
  sillage: "male", nira: "female", harema: "female", shida: "male", noeul: "female",
  sandeul: "male", bailin: "female", tanyang: "male", yaz: "female", orkun: "male",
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

export function voiceDisplayName(id: string) {
  return id.charAt(0).toUpperCase() + id.slice(1);
}
