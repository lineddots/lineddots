import { IUniform } from '@lined/engine';

export const OutputShader: {
    name: string;
    uniforms: {
        tDiffuse: IUniform;
        toneMappingExposure: IUniform;
    };
    vertexShader: string;
    fragmentShader: string;
};
