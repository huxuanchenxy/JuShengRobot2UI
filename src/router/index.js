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
    path: '/upload',
    name: 'upload',
    component: () =>
        import('../views/Upload.vue')
},
{
    path: '/export',
    name: 'export',
    component: () =>
        import('../views/Export.vue')
},
{
    path: '/collectdemand',
    name: 'collectdemand',
    component: () =>
        import('../views/configs/CollectDemand.vue')
},
{
    path: '/robot',
    name: 'robot',
    component: () =>
        import('../views/configs/Robot.vue')
},
{
    path: '/dict',
    name: 'dict',
    component: () =>
        import('../views/configs/Dict.vue')
},
{
    path: '/taskaction',
    name: 'taskaction',
    component: () =>
        import('../views/configs/TaskAction.vue')
},
{
    path: '/project',
    name: 'project',
    component: () =>
        import('../views/configs/Project.vue')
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