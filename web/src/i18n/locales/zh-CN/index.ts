import assistant from "./assistant";
import browser from "./browser";
import collaboration from "./collaboration";
import common from "./common";
import composer from "./composer";
import content from "./content";
import editor from "./editor";
import models from "./models";
import permissions from "./permissions";
import plugins from "./plugins";
import project from "./project";
import provider from "./provider";
import remote from "./remote";
import schedule from "./schedule";
import sessions from "./sessions";
import settings from "./settings";
import studio from "./studio";
import tools from "./tools";
import transcript from "./transcript";
import workspace from "./workspace";

export default {
  ...assistant,
  ...browser,
  ...collaboration,
  ...common,
  ...composer,
  ...content,
  ...editor,
  ...models,
  ...permissions,
  ...plugins,
  ...project,
  ...provider,
  ...remote,
  ...schedule,
  ...sessions,
  ...settings,
  ...studio,
  ...tools,
  ...transcript,
  ...workspace,
};
