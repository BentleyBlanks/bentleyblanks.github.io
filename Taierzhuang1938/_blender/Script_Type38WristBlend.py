"""Fair the lower wooden wrist against the photographed side silhouette."""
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


def FairWristBlend(doc, views):
    source, (wood, _, _) = Track(doc, views, STOCK)
    section = np.linspace(-.058, .056, 321)
    bottom, top = StockProfile(wood, source[3], section)
    lead, trail = -.041, .042
    front = (section > lead - .010) & (section < lead)
    back = (section > trail) & (section < trail + .010)
    slopes = [np.polyfit(section[mask], bottom[mask], 1)[0] for mask in (front, back)]
    fit = CubicHermiteSpline((lead, trail), np.interp((lead, trail), section, bottom), slopes)
    desired = fit(np.clip(section, lead, trail))
    ends = Ramp(lead, lead + .011, section) * (1 - Ramp(trail - .013, trail, section))
    lift = .77 * ends * np.maximum(0, desired - bottom)

    def Fair(points):
        corrected = points.copy()
        side, up, length = points.T
        under = np.interp(length, section, bottom)
        height = np.interp(length, section, top - bottom)
        depth = (up - under) / np.maximum(.001, height)
        low = 1 - Ramp(.025, .40, depth)
        # Preserve the side nearest the right palm while easing the lower
        # and inner surfaces.
        palm = Ramp(.004, .014, side) * np.exp(-((length - .003) / .027)**2)
        palm *= Ramp(.004, .115, depth)
        corrected[:, 1] += low * (1 - .96 * palm) * np.interp(length, section, lift, left=0, right=0)
        return corrected

    moved = ApplyContour(doc, views, STOCK, Fair)
    updated, (points, _, _) = Track(doc, views, STOCK)
    floor, ceiling = StockProfile(points, updated[3], section)
    sample = ends > .75
    errorBefore = np.mean(abs(bottom[sample] - desired[sample]))
    errorAfter = np.mean(abs(floor[sample] - desired[sample]))
    assert moved and errorAfter < errorBefore
    assert np.allclose(ceiling, top, atol=1e-7, rtol=0)
    return moved, len(section), float(errorAfter / errorBefore)


def FinishWristBlend(doc, views):
    vertices, sections, profileRatio = FairWristBlend(doc, views)
    images, aoSamples = RebakeWoodCavities(doc, views, window=(-.044, -.023, .036, .055))
    doc['asset']['extras']['version'] = 'Type38_WristBlend67'
    return {'images': images, 'vertices': vertices, 'sections': sections,
            'profileErrorRatio': round(profileRatio, 5), 'aoSamples': aoSamples}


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
    assert doc['asset']['extras']['version'] == 'Type38_HandlePolish66'
    manifest['wristBlend'] = FinishWristBlend(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
