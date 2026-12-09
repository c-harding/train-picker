import type { TrainOnLine } from '../lineNeeds';
import { state } from '../state';
import { consist } from './consist';

/** Where the train's two ends are along the track (its s is its middle). */
export const trainEnds = () => ({ rear: state.s - consist.length / 2, front: state.s + consist.length / 2 });

/** The train as the map sees it (see TrainOnLine). */
export const trainOnLine: TrainOnLine = {
  mid: () => state.s,
  setMid: (mid) => {
    state.s = mid;
  },
  rear: () => trainEnds().rear,
  front: () => trainEnds().front,
};
