import { IUniform, RawShaderMaterial } from '@lined/engine';

import { Pass } from "./Pass.js";

declare class OutputPass extends Pass {
    readonly isOutputPass: true;

    uniforms: Record<string, IUniform>;
    material: RawShaderMaterial;

    constructor();
}

export { OutputPass };
