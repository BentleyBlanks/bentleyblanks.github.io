"""Fair the visible lower wrist contour and rebake its local wood occlusion."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.interpolate import CubicHermiteSpline

from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import STOCK
from Script_Type38SpecimenDetails import ApplyContour
from Script_Type38StockFinish import RebakeWoodCavities
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import Track
from Script_Type38WristFinish import StockProfile


def FairLowerWrist(doc, views):
    source, (wood, _, _) = Track(doc, views, STOCK)
    samples = np.linspace(-.032, .054, 241)
    low, high = StockProfile(wood, source[3], samples)
    lead, tail = -.025, .049
    front = (samples > lead - .005) & (samples < lead + .003)
    rear = (samples > tail - .003) & (samples < tail + .005)
    slopes = [np.polyfit(samples[area], low[area], 1)[0] for area in (front, rear)]
    values = np.interp([lead, tail], samples, low)
    fitted = CubicHermiteSpline([lead, tail], values, slopes)
    target = fitted(np.clip(samples, lead, tail))
    blend = Ramp(lead, lead + .010, samples) * (1 - Ramp(tail - .009, tail, samples))
    proposed = .91 * blend * np.maximum(0, target - low)
    # Reserve the upper side of the wood near the closest palm surface.
    grip = 1 - Ramp(.010, .031, samples)
    first = .07 * (1 - grip)
    last = .56 - .40 * grip
    room = .53 * (last - first) * (high - low)
    change = room * np.tanh(proposed / room)

    def Fair(points):
        result = points.copy()
        _, up, length = points.T
        bottom = np.interp(length, samples, low)
        top = np.interp(length, samples, high)
        thickness = np.maximum(.001, top - bottom)
        depth = (up - bottom) / thickness
        start = np.interp(length, samples, first)
        stop = np.interp(length, samples, last)
        lift = np.interp(length, samples, change, left=0, right=0)
        result[:, 1] += lift * (1 - Ramp(start, stop, depth))
        return result

    moved = ApplyContour(doc, views, STOCK, Fair)
    updated, (points, _, _) = Track(doc, views, STOCK)
    floor, ceiling = StockProfile(points, updated[3], samples)
    assert moved > 0 and np.allclose(ceiling, high, atol=1e-7, rtol=0)
    span = blend > .5
    assert np.mean(abs(floor[span] - target[span])) < np.mean(abs(low[span] - target[span]))
    return moved, len(samples)


def FinishWristContour(doc, views):
    vertices, profileSamples = FairLowerWrist(doc, views)
    images, aoSamples = RebakeWoodCavities(doc, views, window=(-.046, -.027, .050, .074))
    doc['asset']['extras']['version'] = 'Type38_WristContour57'
    result = {'vertices': vertices, 'profileSamples': profileSamples, 'aoSamples': aoSamples,
              'images': sorted(set(images))}
    print('Wrist contour', result, flush=True)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input / 'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input / 'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input / 'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_StockFinish56'
    manifest['wristContour'] = FinishWristContour(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
