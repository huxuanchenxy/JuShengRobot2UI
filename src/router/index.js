import NProgress from 'nprogress'
import 'nprogress/nprogress.css'
import { createRouter, createWebHashHistory } from 'vue-router'
import Home from '../views/Home.vue'
const routes = [{
    path: '/',
    name: 'Home',
    component: Home
},
{
    path: '/about',
    name: 'About',
    component: () =>
        import('../views/About.vue')
},
{
    path: '/upload1',
    name: 'upload1',
    component: () =>
        import('../views/Upload1.vue')
}
]
const router = createRouter({
    history: createWebHashHistory(),
    routes

})



//路由拦截
router.beforeEach((to, from, next) => {
    NProgress.start();

    next();
})
//登录后
router.afterEach(transition => {
    NProgress.done();
});
export default router