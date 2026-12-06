// Ground, city ruins and simple props: texture x vertex colour, lit, with the fog of war.
// Vertex alpha drives a pulsing glow (virit-tinted ground, web). Built-in render pipeline.
Shader "Virit/World"
{
    Properties
    {
        _MainTex ("Albedo", 2D) = "white" {}
        _Color ("Tint", Color) = (1, 1, 1, 1)
        _DetailTex ("Detail", 2D) = "gray" {}
        _DetailScale ("Detail scale", Float) = 0.35
        _DetailAmt ("Detail amount", Range(0, 1)) = 0.45
        _FogTex ("Fog of war", 2D) = "white" {}
        _MapSize ("Map size in tiles", Vector) = (64, 64, 0, 0)
        _GlowColor ("Glow", Color) = (0.62, 0.17, 1, 1)
        _Smooth ("Smoothness", Range(0, 1)) = 0.12
        _WebColor ("Weave", Color) = (0.23, 0.11, 0.27, 1)
        _WebGlow ("Weave glow", Color) = (0.64, 0.28, 0.78, 1)
    }
    SubShader
    {
        Tags { "RenderType" = "Opaque" }
        LOD 200

        CGPROGRAM
        #pragma surface surf Standard fullforwardshadows vertex:vert
        #pragma target 3.0

        sampler2D _MainTex;
        sampler2D _DetailTex;
        sampler2D _FogTex;
        fixed4 _Color;
        fixed4 _GlowColor;
        fixed4 _WebColor;
        fixed4 _WebGlow;
        float4 _MapSize;
        half _DetailScale;
        half _DetailAmt;
        half _Smooth;

        struct Input
        {
            float2 uv_MainTex;
            float4 vcol;
            float3 worldPos;
        };

        void vert(inout appdata_full v, out Input o)
        {
            UNITY_INITIALIZE_OUTPUT(Input, o);
            o.vcol = v.color;
        }

        void surf(Input IN, inout SurfaceOutputStandard o)
        {
            float2 xz = IN.worldPos.xz;
            // fog of war: R how much is seen, G the Weave (infected creep) on the ground
            fixed4 fz = tex2D(_FogTex, xz / _MapSize.xy);
            fixed fog = fz.r;
            fixed web = fz.g * step(0.0, xz.x) * step(0.0, xz.y) * step(xz.x, _MapSize.x) * step(xz.y, _MapSize.y);
            fixed d = tex2D(_DetailTex, xz * _DetailScale).r;
            fixed3 c = tex2D(_MainTex, IN.uv_MainTex).rgb * IN.vcol.rgb * _Color.rgb;
            c *= lerp(1.0, d * 2.0, _DetailAmt);
            float veins = smoothstep(0.55, 0.75, d) * web;
            c = lerp(c, _WebColor.rgb * (0.8 + d * 0.5), web * 0.75);
            o.Albedo = c * fog;
            o.Metallic = 0;
            o.Smoothness = _Smooth + web * 0.25;
            float pulse = 0.65 + 0.35 * sin(_Time.y * 2.3 - (xz.x + xz.y) * 1.3);
            o.Emission = (_GlowColor.rgb * IN.vcol.a * pulse + _WebGlow.rgb * veins * 0.35 * pulse) * fog;
        }
        ENDCG
    }
    FallBack "Diffuse"
}
