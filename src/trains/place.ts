import type { TrainOnLine } from '../lineNeeds';
import { state } from '../state';
import { consist } from './consist';
import { layChain } from './chain';
import { train } from './train';

/** Where the train's two ends are along the track, laid as it is (see layChain); its s is its middle. */
export function trainEnds(): { rear: number; front: number } {
  // (not built yet for this stock: as on the straight)
  if (train.cars.length !== consist.unitCars.length + consist.coaches.length + (consist.unit ? 0 : 1)) return { rear: state.s - consist.length / 2, front: state.s + consist.length / 2 };
  const { rear, front } = layChain(train.cars, state.s);
  return { rear, front };
}

/** The train as the map sees it (see TrainOnLine). */
export const trainOnLine: TrainOnLine = {
  mid: () => state.s,
  setMid: (mid) => {
    state.s = mid;
  },
  rear: () => trainEnds().rear,
  front: () => trainEnds().front,
};
