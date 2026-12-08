import "server-only";
import allflameHoldout from "./models/holdout/Allflame.json";
import mirageHoldout from "./models/holdout/Mirage.json";
import dawnOfTheHuntHoldout from "./models/holdout/poe2/Dawn of the Hunt.json";
import fateOfTheVaalHoldout from "./models/holdout/poe2/Fate of the Vaal.json";
import forbiddenRitesHoldout from "./models/holdout/poe2/Forbidden Rites.json";
import riseOfTheAbyssalHoldout from "./models/holdout/poe2/Rise of the Abyssal.json";
import runesOfAldurHoldout from "./models/holdout/poe2/Runes of Aldur.json";
import type { Game } from "./games";
import { createPredictor, type PredictorModel, type PredictorRuntime } from "./prediction-model";

/**
 * The model the Past league simulator scores each league with: one trained WITHOUT that league
 * (ml/fit_production.py validate writes it as ml/cache/tsrows/model_holdout_<League>.json; copy it to
 * lib/models/holdout/<League>.json after a retrain; PoE2's from ml/cache/tsrows-poe2 to
 * lib/models/holdout/poe2/<League>.json - ml/README.md section 14). The shipped lib/models/predictor.json trains on
 * every finished league, so replaying one of them with it would grade the model on its own training
 * data. Only the simulator imports this file, so these ~4.6 MB models don't ship with other routes.
 */
const MODELS: Record<Game, Record<string, PredictorModel>> = {
  poe1: {
    Allflame: allflameHoldout as unknown as PredictorModel,
    Mirage: mirageHoldout as unknown as PredictorModel,
  },
  poe2: {
    "Dawn of the Hunt": dawnOfTheHuntHoldout as unknown as PredictorModel,
    "Rise of the Abyssal": riseOfTheAbyssalHoldout as unknown as PredictorModel,
    "Fate of the Vaal": fateOfTheVaalHoldout as unknown as PredictorModel,
    "Runes of Aldur": runesOfAldurHoldout as unknown as PredictorModel,
    "Forbidden Rites": forbiddenRitesHoldout as unknown as PredictorModel,
  },
};

const runtimes = new Map<string, PredictorRuntime>();

export function holdoutRuntime(league: string, game: Game = "poe1"): PredictorRuntime {
  const model = MODELS[game][league];
  if (!model) throw new Error(`No ${game} model trained without ${league} in lib/models/holdout/`);
  const key = `${game}:${league}`;
  let rt = runtimes.get(key);
  if (!rt) runtimes.set(key, (rt = createPredictor(model)));
  return rt;
}
