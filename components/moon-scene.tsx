"use client";

import { Canvas, useLoader, useThree } from "@react-three/fiber";
import { Suspense, useLayoutEffect, useRef, useState } from "react";
import {
  type DirectionalLight,
  Matrix4,
  type Mesh,
  type PerspectiveCamera,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
} from "three";

import { ErrorBoundary } from "@/components/error-boundary";
import { LUNAR_SHARE, type MoonSolution } from "@/lib/astro";
import { TEXTURES } from "@/lib/textures";

/**
 * Lunar body frame -> sphere geometry frame.
 *
 * three's SphereGeometry puts u=0 at -X and increases u as a positive rotation
 * about +Y, and its uv.y=1 (the image's top row, with the default flipY) sits at
 * +Y. So for a north-up equirectangular map, lunar north lands on +Y and
 * selenographic longitude runs eastward with u.
 *
 * Which longitude sits at u=0 depends on the map product. This one is centred on
 * 0 degrees, i.e. lon 0 is at u=0.5 -> geometry +X. Calibrated from the image
 * rather than by eye: Mare Crisium (17N, 59E) is the isolated dark patch at
 * u=0.667, which puts lon 0 at u=0.503. Cross-checks: the far side brightness
 * peak falls at u=0.99 (180 degrees) and the western mare boundary at u=0.29
 * (Oceanus Procellarum, about 77W).
 *
 * Columns are the geometry axes expressed in body coordinates.
 */
const TEXTURE_FIX = new Matrix4().makeBasis(
  new Vector3(1, 0, 0),
  new Vector3(0, 0, 1),
  new Vector3(0, -1, 0)
);

const LIGHT_DISTANCE = 100;

/**
 * How the surface scatters sunlight: the lunar-Lambert law, in place of three's
 * plain Lambert.
 *
 * Regolith is loose, mutually shadowing grains that throw light back toward its
 * source, so near full moon radiance goes as mu0 / (mu0 + mu) and the disk is
 * lit evenly from edge to edge. With plain Lambert it would be a shaded ball.
 * As the sun moves round, the surface behaves more like Lambert and falls away
 * toward the edge. L sets the blend from the phase angle in degrees, using the
 * coefficients USGS uses for its lunar mosaics (LUNAR_SHARE).
 *
 * The gate reads the smooth sphere's own normal. Relief comes from a normal map,
 * so past the terminator some facets still tilt toward the sun even though the
 * ground around them is in shadow, and near the limb they showed as white specks
 * on the night side. It fades out 4.6 degrees past the terminator, about as far
 * as the moon's tallest peaks really do catch the sun.
 *
 * Contrast and exposure are photography, not physics. The maps are linear and
 * honest, which on a dark page reads as flat grey, so albedo gets the kind of
 * contrast a photograph has. It is applied to the ground and not to the light,
 * so the terminator stays exactly where the geometry puts it. The canvas is
 * `flat` with no tone mapping, so the last line rolls highlights off instead of
 * clipping them.
 *
 * Only direct light is touched, so the ambient earthshine below keeps its own
 * geometry. This assumes the scene's one and only direct light is the sun, and
 * the scene holds nothing with gloss: regolith has none, so specular is dropped.
 */
const [L0, L1, L2, L3] = LUNAR_SHARE.map((k) => k.toFixed(8));
const LUNAR_BRDF = `
#if NUM_DIR_LIGHTS > 0
	{
		vec3 sunDir = directionalLights[ 0 ].direction;
		float mu0 = max( dot( geometryNormal, sunDir ), 0.0 );
		float mu = max( dot( geometryNormal, geometryViewDir ), 0.0 );
		float phase = degrees( acos( clamp( sunDir.z, -1.0, 1.0 ) ) );
		float L = clamp( ${L0} + phase * ( ${L1} + phase * ( ${L2} + phase * ${L3} ) ), 0.0, 1.0 );
		// The epsilon keeps the exact silhouette, where both cosines vanish, out
		// of 0 / 0.
		float light = mix( mu0, 2.0 * mu0 / max( mu0 + mu, 1e-4 ), L );
		light *= smoothstep( -0.08, 0.02, dot( normalize( vNormal ), sunDir ) );
		vec3 ground = diffuseColor.rgb;
		ground *= pow( dot( ground, vec3( 0.2126, 0.7152, 0.0722 ) ) / 0.25, 0.8 );
		vec3 lit = 0.65 * directionalLights[ 0 ].color * ground * light;
		reflectedLight.directDiffuse = lit / pow( 1.0 + lit * lit * lit * lit, vec3( 0.25 ) );
		reflectedLight.directSpecular = vec3( 0.0 );
	}
#endif
#include <lights_fragment_end>
`;

/** Shared by the textured moon and its fallback, so the disk does not change
    brightness the moment the surface maps land. */
function applyLunarBrdf(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <lights_fragment_end>",
    LUNAR_BRDF
  );
}

/** The closest the moon ever gets to anyone, in moon radii, and its share of the
 *  shorter side of its box when it does. Every other moon is smaller, down to 86%
    of that, in the proportions you would see in the sky. */
const CLOSEST = 201;
const CLOSEST_FILL = 0.8;

/** A telescope with fixed zoom, standing at the moon's real distance. Any nearer
    and the edge regions would go missing while the middle bulged. */
function FitCamera({ distance }: { distance: number }) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);

  useLayoutEffect(() => {
    // The fov is vertical, so a box taller than it is wide needs a wider one.
    const shortSide = Math.min(1, size.width / size.height);
    const edge = Math.tan(Math.asin(1 / CLOSEST)) / (CLOSEST_FILL * shortSide);
    /* oxlint-disable react/immutability -- three objects are mutable by design */
    camera.fov = (Math.atan(edge) * 360) / Math.PI;
    camera.position.set(0, 0, distance);
    // Hug the sphere, for depth precision.
    camera.near = distance - 2;
    camera.far = distance + 2;
    /* oxlint-enable react/immutability */
    camera.updateProjectionMatrix();
    // The frameloop is on demand, so ask for a frame.
    invalidate();
  }, [camera, distance, size, invalidate]);

  return null;
}

function Lighting({ sol }: { sol: MoonSolution }) {
  const light = useRef<DirectionalLight>(null);
  const { invalidate } = useThree();

  useLayoutEffect(() => {
    if (!light.current) {
      return;
    }
    const [x, y, z] = sol.sunDir;
    light.current.position.set(
      x * LIGHT_DISTANCE,
      y * LIGHT_DISTANCE,
      z * LIGHT_DISTANCE
    );
    light.current.target.position.set(0, 0, 0);
    light.current.target.updateMatrixWorld();
    invalidate();
  }, [sol, invalidate]);

  return (
    <>
      {/* Earthshine. Earth's lit fraction seen from the moon is the complement
          of the moon's phase, so this is brightest at new moon and gone at full,
          which is exactly when you can and cannot see it. */}
      <ambientLight intensity={0.025 * (1 - sol.illumFraction)} />
      {/* The sun, dimming away from full. The cube root is how eyes compress
          brightness: a true quarter moon would look underexposed beside a full
          one, where in the sky you simply adapt. */}
      <directionalLight
        intensity={Math.cbrt(sol.groundBrightness)}
        ref={light}
      />
    </>
  );
}

function useOrientation(sol: MoonSolution) {
  const mesh = useRef<Mesh>(null);
  const { invalidate } = useThree();

  useLayoutEffect(() => {
    if (!mesh.current) {
      return;
    }
    const { x, y, z } = sol.bodyAxes;
    const sceneFromBody = new Matrix4().makeBasis(
      new Vector3(...x),
      new Vector3(...y),
      new Vector3(...z)
    );
    mesh.current.quaternion.setFromRotationMatrix(
      sceneFromBody.multiply(TEXTURE_FIX)
    );
    invalidate();
  }, [sol, invalidate]);

  return mesh;
}

/** Shown while the surface maps download. Untextured, but lit from the correct
    direction, so the phase is readable in the first frame. */
function PlainMoon({ sol }: { sol: MoonSolution }) {
  const mesh = useOrientation(sol);
  return (
    <mesh ref={mesh}>
      <sphereGeometry args={[1, 64, 64]} />
      <meshStandardMaterial
        color="#9d9d9a"
        metalness={0}
        onBeforeCompile={applyLunarBrdf}
        roughness={1}
      />
    </mesh>
  );
}

function TexturedMoon({ sol }: { sol: MoonSolution }) {
  const mesh = useOrientation(sol);
  const anisotropy = useThree((s) => s.gl.capabilities.getMaxAnisotropy());
  const [color, normal] = useLoader(TextureLoader, [
    TEXTURES.color,
    TEXTURES.normal,
  ]);

  return (
    <mesh ref={mesh}>
      {/* 128 segments: silhouette error is 3e-4 of the radius, sub-pixel at any
          size this renders. Relief comes from the normal map, not geometry. */}
      <sphereGeometry args={[1, 128, 128]} />
      {/* The normal map is data and stays linear, which is three's default. */}
      <meshStandardMaterial
        map={color}
        map-anisotropy={anisotropy}
        map-colorSpace={SRGBColorSpace}
        metalness={0}
        normalMap={normal}
        normalMap-anisotropy={anisotropy}
        onBeforeCompile={applyLunarBrdf}
        roughness={1}
      />
    </mesh>
  );
}

/** r3f creates the renderer outside React, so a missing WebGL never reaches an
    error boundary: the stage just stays empty. Ask before mounting instead. */
function hasWebGL(): boolean {
  const context = document.createElement("canvas").getContext("webgl2");
  // Browsers cap live contexts, so hand the probe's straight back.
  context?.getExtension("WEBGL_lose_context")?.loseContext();
  return context !== null;
}

export default function MoonScene({ sol }: { sol: MoonSolution }) {
  // oxlint-disable-next-line react/hook-use-state -- asked once, never set
  const [supported] = useState(hasWebGL);
  if (!supported) {
    return (
      <p className="px-gutter text-muted-foreground grid h-full place-items-center text-center">
        The 3D view needs WebGL, which this browser has turned off.
      </p>
    );
  }
  const plain = <PlainMoon sol={sol} />;
  return (
    <Canvas
      // `flat` disables ACES tone mapping, which crushes the midtones of a
      // single-light matte surface. Nothing here has any HDR range to map.
      // Three device pixels per CSS pixel on an iPhone. Affordable because a
      // frame is only drawn when the solution changes.
      dpr={[1, 3]}
      flat
      // Nothing animates: the light only moves when the solution changes.
      frameloop="demand"
      gl={{ alpha: true, antialias: true }}
      // Phones drop the context of a backgrounded tab. three rebuilds itself when
      // it returns, but on demand nothing would ever ask for that first frame.
      onCreated={({ gl, invalidate }) => {
        gl.domElement.addEventListener("webglcontextrestored", () =>
          invalidate()
        );
      }}
    >
      <FitCamera distance={sol.distance} />
      <Lighting sol={sol} />
      {/* A map that fails to download costs the surface detail, not the page. */}
      <ErrorBoundary fallback={plain}>
        <Suspense fallback={plain}>
          <TexturedMoon sol={sol} />
        </Suspense>
      </ErrorBoundary>
    </Canvas>
  );
}
