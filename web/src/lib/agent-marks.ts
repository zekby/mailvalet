// The marks of the agents people connect most, found by the name an agent gives itself. Each is an SVG file of an icon package.
import amp from "@lobehub/icons-static-svg/icons/amp-color.svg?raw"
import claude from "@lobehub/icons-static-svg/icons/claude-color.svg?raw"
import claudeCode from "@lobehub/icons-static-svg/icons/claudecode-color.svg?raw"
import cline from "@lobehub/icons-static-svg/icons/cline.svg?raw"
import codex from "@lobehub/icons-static-svg/icons/codex-color.svg?raw"
import cursor from "@lobehub/icons-static-svg/icons/cursor.svg?raw"
import deepseek from "@lobehub/icons-static-svg/icons/deepseek-color.svg?raw"
import devin from "@lobehub/icons-static-svg/icons/devin-color.svg?raw"
import gemini from "@lobehub/icons-static-svg/icons/gemini-color.svg?raw"
import copilot from "@lobehub/icons-static-svg/icons/githubcopilot.svg?raw"
import goose from "@lobehub/icons-static-svg/icons/goose.svg?raw"
import grok from "@lobehub/icons-static-svg/icons/grok.svg?raw"
import kiloCode from "@lobehub/icons-static-svg/icons/kilocode.svg?raw"
import kimi from "@lobehub/icons-static-svg/icons/kimi-color.svg?raw"
import kiro from "@lobehub/icons-static-svg/icons/kiro-color.svg?raw"
import lmStudio from "@lobehub/icons-static-svg/icons/lmstudio.svg?raw"
import lovable from "@lobehub/icons-static-svg/icons/lovable-color.svg?raw"
import manus from "@lobehub/icons-static-svg/icons/manus.svg?raw"
import metaAi from "@lobehub/icons-static-svg/icons/metaai-color.svg?raw"
import mistral from "@lobehub/icons-static-svg/icons/mistral-color.svg?raw"
import n8n from "@lobehub/icons-static-svg/icons/n8n-color.svg?raw"
import openai from "@lobehub/icons-static-svg/icons/openai.svg?raw"
import opencode from "@lobehub/icons-static-svg/icons/opencode.svg?raw"
import perplexity from "@lobehub/icons-static-svg/icons/perplexity-color.svg?raw"
import qwen from "@lobehub/icons-static-svg/icons/qwen-color.svg?raw"
import replit from "@lobehub/icons-static-svg/icons/replit-color.svg?raw"
import rooCode from "@lobehub/icons-static-svg/icons/roocode.svg?raw"
import trae from "@lobehub/icons-static-svg/icons/trae-color.svg?raw"
import windsurf from "@lobehub/icons-static-svg/icons/windsurf.svg?raw"
import zapier from "@lobehub/icons-static-svg/icons/zapier-color.svg?raw"

/** SVG markup by agent name. The first that fits wins, so a name comes before a shorter one inside it ("Claude Code" before "Claude"). */
const MARKS: [RegExp, string][] = [
  [/codex/i, codex],
  [/chatgpt|openai/i, openai],
  [/claude code/i, claudeCode],
  [/claude/i, claude],
  [/cursor/i, cursor],
  [/copilot/i, copilot],
  [/gemini/i, gemini],
  [/perplexity/i, perplexity],
  [/windsurf/i, windsurf],
  [/mistral|le chat/i, mistral],
  [/grok/i, grok],
  [/deepseek/i, deepseek],
  [/kimi/i, kimi],
  [/qwen/i, qwen],
  [/meta ai/i, metaAi],
  [/manus/i, manus],
  [/goose/i, goose],
  [/cline/i, cline],
  [/roo ?code/i, rooCode],
  [/kilo ?code/i, kiloCode],
  [/^amp\b/i, amp],
  [/opencode/i, opencode],
  [/devin/i, devin],
  [/kiro/i, kiro],
  [/trae/i, trae],
  [/lovable/i, lovable],
  [/replit/i, replit],
  [/lm ?studio/i, lmStudio],
  [/n8n/i, n8n],
  [/zapier/i, zapier],
]

export const agentMarkOf = (name: string): string | undefined => MARKS.find(([named]) => named.test(name))?.[1]
