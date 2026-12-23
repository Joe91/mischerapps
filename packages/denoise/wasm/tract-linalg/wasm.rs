//! f32 matrix kernels for WASM SIMD (simd128), which this version of the crate does not have.
//! Products are added in the same order as in the generic kernels and without fused multiply-add,
//! so the results are bit-identical to theirs.
use std::arch::wasm32::*;

use crate::frame::mmm::*;
use crate::Ops;

pub fn plug(ops: &mut Ops) {
    ops.mmm_f32_impls = vec![WasmMmm::<8, 2, 4>::mmm()];
    ops.mmm_f32 = Box::new(|_, _, _| WasmMmm::<8, 2, 4>::mmm());
    ops.mmv_f32 = Box::new(|_, _| WasmMmm::<16, 4, 1>::mmm());
}

/// `MR` rows as `V` = MR / 4 vectors, `NR` columns.
#[derive(Copy, Clone, Debug)]
pub struct WasmMmm<const MR: usize, const V: usize, const NR: usize>;

impl<const MR: usize, const V: usize, const NR: usize> WasmMmm<MR, V, NR> {
    /// Applies `f(value, row, column)` to every element.
    #[inline(always)]
    unsafe fn each(ab: &mut [[v128; V]; NR], f: impl Fn(f32, usize, usize) -> f32) {
        for (j, col) in ab.iter_mut().enumerate() {
            let col = col.as_mut_ptr() as *mut f32;
            for i in 0..MR {
                *col.add(i) = f(*col.add(i), i, j);
            }
        }
    }
}

#[inline(always)]
fn min(a: f32, b: f32) -> f32 {
    if a < b { a } else { b }
}

#[inline(always)]
fn max(a: f32, b: f32) -> f32 {
    if a > b { a } else { b }
}

impl<const MR: usize, const V: usize, const NR: usize> MatMatMulKer<f32> for WasmMmm<MR, V, NR> {
    fn name() -> &'static str {
        if NR == 1 { "wasm_f32_mmv" } else { "wasm_f32_mmm" }
    }
    #[inline(always)]
    fn mr() -> usize {
        MR
    }
    #[inline(always)]
    fn nr() -> usize {
        NR
    }
    fn end_padding_packed_a() -> usize {
        0
    }
    fn end_padding_packed_b() -> usize {
        0
    }
    fn alignment_bytes_packed_a() -> usize {
        16
    }
    fn alignment_bytes_packed_b() -> usize {
        4
    }

    #[inline(never)]
    fn kernel(spec: &[FusedKerSpec<f32>]) -> isize {
        assert!(MR == 4 * V);
        unsafe {
            let mut ab = [[f32x4_splat(0.0); V]; NR];
            for op in spec {
                match *op {
                    FusedKerSpec::Done => break,
                    FusedKerSpec::Clear => ab = [[f32x4_splat(0.0); V]; NR],
                    FusedKerSpec::ScalarMin(m) => Self::each(&mut ab, |x, _, _| min(m, x)),
                    FusedKerSpec::ScalarMax(m) => Self::each(&mut ab, |x, _, _| max(m, x)),
                    FusedKerSpec::ScalarAdd(m) => Self::each(&mut ab, |x, _, _| m + x),
                    FusedKerSpec::ScalarMul(m) => Self::each(&mut ab, |x, _, _| m * x),
                    FusedKerSpec::ScalarSub(m) => Self::each(&mut ab, |x, _, _| m - x),
                    FusedKerSpec::ScalarSubF(m) => Self::each(&mut ab, |x, _, _| x - m),
                    FusedKerSpec::LeakyRelu(m) => {
                        Self::each(&mut ab, |x, _, _| if x > 0.0 { x } else { m * x })
                    }
                    FusedKerSpec::PerRowMin(p) => Self::each(&mut ab, |x, i, _| min(*p.add(i), x)),
                    FusedKerSpec::PerRowMax(p) => Self::each(&mut ab, |x, i, _| max(*p.add(i), x)),
                    FusedKerSpec::PerRowAdd(p) => Self::each(&mut ab, |x, i, _| *p.add(i) + x),
                    FusedKerSpec::PerRowMul(p) => Self::each(&mut ab, |x, i, _| *p.add(i) * x),
                    FusedKerSpec::PerRowSub(p) => Self::each(&mut ab, |x, i, _| *p.add(i) - x),
                    FusedKerSpec::PerRowSubF(p) => Self::each(&mut ab, |x, i, _| x - *p.add(i)),
                    FusedKerSpec::PerColMin(p) => Self::each(&mut ab, |x, _, j| min(*p.add(j), x)),
                    FusedKerSpec::PerColMax(p) => Self::each(&mut ab, |x, _, j| max(*p.add(j), x)),
                    FusedKerSpec::PerColAdd(p) => Self::each(&mut ab, |x, _, j| *p.add(j) + x),
                    FusedKerSpec::PerColMul(p) => Self::each(&mut ab, |x, _, j| *p.add(j) * x),
                    FusedKerSpec::PerColSub(p) => Self::each(&mut ab, |x, _, j| *p.add(j) - x),
                    FusedKerSpec::PerColSubF(p) => Self::each(&mut ab, |x, _, j| x - *p.add(j)),
                    FusedKerSpec::AddRowColProducts(rows, cols) => {
                        Self::each(&mut ab, |x, i, j| x + *rows.add(i) * *cols.add(j))
                    }
                    FusedKerSpec::AddUnicast(t) => {
                        assert!(t.item_size == 4);
                        Self::each(&mut ab, |x, i, j| {
                            let o = t.row_byte_stride * i as isize + t.col_byte_stride * j as isize;
                            x + *(t.ptr.offset(o) as *const f32)
                        })
                    }
                    FusedKerSpec::AddMatMul { k, pa, pb, .. } => {
                        let (mut a, mut b) = (pa as *const v128, pb as *const f32);
                        let mut acc = ab;
                        for _ in 0..k {
                            let rows: [v128; V] = std::array::from_fn(|v| v128_load(a.add(v)));
                            for j in 0..NR {
                                let x = v128_load32_splat(b.add(j) as *const u32);
                                for v in 0..V {
                                    acc[j][v] = f32x4_add(acc[j][v], f32x4_mul(rows[v], x));
                                }
                            }
                            a = a.add(V);
                            b = b.add(NR);
                        }
                        ab = acc;
                    }
                    FusedKerSpec::Store(t) => {
                        assert!(t.item_size == 4);
                        for (j, col) in ab.iter().enumerate() {
                            let to = t.ptr.offset(t.col_byte_stride * j as isize);
                            if t.row_byte_stride == 4 {
                                for v in 0..V {
                                    v128_store((to as *mut v128).add(v), col[v]);
                                }
                            } else {
                                let col = col.as_ptr() as *const f32;
                                for i in 0..MR {
                                    *(to.offset(t.row_byte_stride * i as isize) as *mut f32) = *col.add(i);
                                }
                            }
                        }
                    }
                    // integer (quantised) operations
                    FusedKerSpec::QScale(..)
                    | FusedKerSpec::RoundingShiftRight(..)
                    | FusedKerSpec::ShiftLeft(..) => unimplemented!("not for f32"),
                }
            }
        }
        0
    }
}
